//! What Tara can do with sandboxes, for the person whose chat it is. A chat has no system prompt, so the
//! descriptions carry the guidance.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::Error;
use uuid::Uuid;

use crate::{FREE_MAX_SECONDS, MAX_COMMAND_SECONDS, MAX_SECONDS, MIN_SECONDS, Sandbox, Sandboxes, Source};

/// How much of a command's output, from its end, a model is given.
const OUTPUT_CHARS: usize = 12_000;
const FILE_CHARS: usize = 60_000;

pub struct Spec {
    pub name: &'static str,
    pub description: String,
    pub input_schema: Value,
    /// Safe to run again after a crash.
    pub repeatable: bool,
    /// The person says yes first.
    pub ask_first: bool,
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

fn spec(name: &'static str, description: impl Into<String>, input_schema: Value, repeatable: bool) -> Spec {
    Spec {
        name,
        description: description.into(),
        input_schema,
        repeatable,
        ask_first: false,
    }
}

impl Sandboxes {
    /// Empty while sandboxes are off.
    pub fn specs(&self) -> Vec<Spec> {
        if !self.available() {
            return Vec::new();
        }
        let id = json!({"type": "string", "format": "uuid", "description": "From start_sandbox or list_sandboxes."});
        let path = json!({"type": "string", "description": "An absolute path, or one relative to the home folder."});
        let start = spec(
            "start_sandbox",
            format!(
                "Start a private Linux machine (2 vCPU, 512 MB) to write and run code in any language: scripts, programs, tests, servers. Use it when the work needs more than a React artifact. It costs the person's credit by the second (about $0.13 an hour), so ask for only the time you need: {MIN_SECONDS} to {MAX_SECONDS} seconds, at most {FREE_MAX_SECONDS} on free credit. It and its files are gone when the time is up or you stop it. Check what is installed before relying on it."
            ),
            object(json!({"seconds": {"type": "integer", "minimum": MIN_SECONDS, "maximum": MAX_SECONDS}}), &[]),
            true,
        );
        vec![
            // It spends money, so the person says yes first.
            Spec { ask_first: true, ..start },
            spec(
                "run_command",
                format!(
                    "Run a bash command in a sandbox and get its output. It waits for the command to end, at most {MAX_COMMAND_SECONDS} seconds. Start a server in the background (nohup ... > server.log 2>&1 &), then read its log and call preview_sandbox."
                ),
                object(
                    json!({"sandboxId": id, "command": {"type": "string"}, "cwd": {"type": "string"}, "seconds": {"type": "integer", "minimum": 1, "maximum": MAX_COMMAND_SECONDS}}),
                    &["sandboxId", "command"],
                ),
                false,
            ),
            spec(
                "write_sandbox_file",
                "Write a whole text file in a sandbox, making or replacing it.",
                object(
                    json!({"sandboxId": id, "path": path, "content": {"type": "string"}}),
                    &["sandboxId", "path", "content"],
                ),
                true,
            ),
            spec(
                "read_sandbox_file",
                "Read a text file from a sandbox.",
                object(json!({"sandboxId": id, "path": path}), &["sandboxId", "path"]),
                true,
            ),
            spec(
                "preview_sandbox",
                "Get the web address of a server listening on a port in a sandbox, to give to the person. The server must listen on 0.0.0.0. Anyone with the address can open it while the sandbox runs, so say so.",
                object(
                    json!({"sandboxId": id, "port": {"type": "integer", "minimum": 1, "maximum": 65535}}),
                    &["sandboxId", "port"],
                ),
                true,
            ),
            spec(
                "list_sandboxes",
                "List the person's recent sandboxes and which are still running.",
                object(json!({}), &[]),
                true,
            ),
            spec(
                "stop_sandbox",
                "Stop a sandbox when the work is done, which stops its cost.",
                object(json!({"sandboxId": id}), &["sandboxId"]),
                true,
            ),
        ]
    }

    /// Runs one of `specs`. The error is a sentence for the model.
    pub async fn call(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value, String> {
        let why = |error: Error| error.1;
        match name {
            "start_sandbox" => {
                let input: Start = parse(arguments)?;
                let started = self.start(account, Source::Chat { once }, input.seconds).await.map_err(why)?;
                Ok(shown(&started))
            }
            "run_command" => {
                let input: Run = parse(arguments)?;
                let output = self
                    .run(account, input.sandbox_id, &input.command, input.cwd.as_deref(), input.seconds)
                    .await
                    .map_err(why)?;
                Ok(json!({"exitCode": output.exit_code, "stdout": tail(&output.stdout), "stderr": tail(&output.stderr)}))
            }
            "write_sandbox_file" => {
                let input: Write = parse(arguments)?;
                let path = self
                    .write_file(account, input.sandbox_id, &input.path, input.content.into())
                    .await
                    .map_err(why)?;
                Ok(json!({"written": path}))
            }
            "read_sandbox_file" => {
                let input: Read = parse(arguments)?;
                let body = self.read_file(account, input.sandbox_id, &input.path).await.map_err(why)?;
                let text = String::from_utf8_lossy(&body);
                let content: String = text.chars().take(FILE_CHARS).collect();
                Ok(json!({"truncated": content.len() < text.len(), "content": content}))
            }
            "preview_sandbox" => {
                let input: Preview = parse(arguments)?;
                Ok(json!({"url": self.preview(account, input.sandbox_id, input.port).await.map_err(why)?}))
            }
            "list_sandboxes" => Ok(json!({"sandboxes": self.list(account).await.map_err(why)?.iter().map(shown).collect::<Vec<_>>()})),
            "stop_sandbox" => {
                let input: One = parse(arguments)?;
                Ok(shown(&self.stop(account, input.sandbox_id).await.map_err(why)?))
            }
            _ => Err("There is no such tool.".into()),
        }
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T, String> {
    serde_json::from_value(arguments).map_err(|error| format!("Invalid arguments: {error}"))
}

fn shown(sandbox: &Sandbox) -> Value {
    json!({"sandboxId": sandbox.id, "status": sandbox.status, "expiresAt": sandbox.expires_at, "costUsd": sandbox.charged.map(|units| units as f64 / 1000.0)})
}

fn tail(text: &str) -> String {
    let long = text.chars().count();
    if long <= OUTPUT_CHARS {
        return text.to_owned();
    }
    format!("[earlier output left out]\n{}", text.chars().skip(long - OUTPUT_CHARS).collect::<String>())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    seconds: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Run {
    sandbox_id: Uuid,
    command: String,
    cwd: Option<String>,
    seconds: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Write {
    sandbox_id: Uuid,
    path: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Read {
    sandbox_id: Uuid,
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preview {
    sandbox_id: Uuid,
    port: u16,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    sandbox_id: Uuid,
}
