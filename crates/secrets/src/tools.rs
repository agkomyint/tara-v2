//! The vault's actions for Tara and for programs at `/v1/apps/secrets`. None of them takes or gives a value: values
//! are pasted on the member's own screen (`routes.rs`) and used by name as `{{secret.NAME}}`.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{By, KINDS, Secrets, check_name};

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: &'static str, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

fn parse<T: for<'de> Deserialize<'de>>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&error.to_string()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ask {
    name: String,
    kind: Option<String>,
    note: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Make {
    name: String,
    note: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Archive {
    secret_id: Uuid,
}

impl Secrets {
    pub fn specs(&self) -> Vec<Spec> {
        let name = json!({"type": "string", "pattern": "^[A-Z][A-Z0-9_]{0,63}$", "description": "Like GITHUB_TOKEN."});
        let note = json!({"type": "string", "maxLength": 300});
        vec![
            spec(
                "list_secrets",
                "list",
                "The names in the person's vault (API keys, passwords, tokens, SSH keys), never their values. To use one, write {{secret.NAME}} where its value goes in another tool's arguments (a command, a file, a connector call); the core puts it in as the tool runs and hides it in what comes back.",
                json!({"archived": {"type": "boolean"}}),
                &[],
                false,
            ),
            spec(
                "ask_for_secret",
                "ask",
                "Ask the person to put a secret in their vault, such as an API key a job needs. Opens a form on their screen where they paste it; you never see it. Never ask for a secret's value in chat. Check with list_secrets once they say it is there.",
                json!({"name": name, "kind": {"type": "string", "enum": KINDS}, "note": {"type": "string", "maxLength": 300, "description": "What it is for, shown on the form."}}),
                &["name"],
                false,
            ),
            spec(
                "make_ssh_key",
                "ssh-key",
                "Make a new SSH key in the person's vault and get its public half, to put on a server or GitHub. The private half stays in the vault; use it as {{secret.NAME}}, for example writing it to ~/.ssh on a machine.",
                json!({"name": name, "note": note}),
                &["name"],
                false,
            ),
            spec(
                "archive_secret",
                "archive",
                "Archive a secret in the person's vault, so it can no longer be used. It can be brought back on their screen.",
                json!({"secretId": {"type": "string", "format": "uuid"}}),
                &["secretId"],
                true,
            ),
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value) -> Result<Value> {
        Ok(match name {
            "list_secrets" => {
                let archived = arguments["archived"].as_bool().unwrap_or(false);
                json!({"available": self.available(), "secrets": self.list(account, archived).await?})
            }
            "ask_for_secret" => {
                let input: Ask = parse(arguments)?;
                check_name(&input.name)?;
                let kind = input.kind.unwrap_or_else(|| "api_key".into());
                if !KINDS.contains(&kind.as_str()) {
                    return Err(bad("kind is api_key, password, token, ssh_key or other"));
                }
                let exists = self.list(account, false).await?.iter().any(|secret| secret.name == input.name);
                json!({
                    "name": input.name,
                    "kind": kind,
                    "note": input.note.unwrap_or_default(),
                    "exists": exists,
                    "asked": "A form to paste it is open on the person's screen. Wait for them to say it is saved.",
                })
            }
            "make_ssh_key" => {
                let input: Make = parse(arguments)?;
                let (id, public) = self.generate_ssh(account, &input.name, input.note.as_deref().unwrap_or(""), By::Tara).await?;
                json!({"secretId": id, "name": input.name, "publicKey": public})
            }
            "archive_secret" => {
                let input: Archive = parse(arguments)?;
                self.change(account, input.secret_id, None, None, Some(true), By::Tara).await?;
                json!({"secretId": input.secret_id, "archived": true})
            }
            _ => return Err(bad("There is no such action")),
        })
    }
}
