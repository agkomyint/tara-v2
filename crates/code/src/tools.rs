//! The Code app's actions: what Tara does as tools and programs do at `/v1/apps/code`. Screens use the same ones.
//! Opening spends credit, so it asks first; the rest spend nothing or stop the spending. Inside an open project, Tara
//! works with the sandbox tools (`run_command`, `edit_sandbox_file` and the rest) on its `sandboxId`.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Code, FOLDER, HOMES, New};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the Code app's actions: `tara code <action>`.
    pub action: &'static str,
    pub description: String,
    pub input_schema: Value,
    /// The person says yes first.
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: String, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

impl Code {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let prices: Vec<String> = self
            .sizes()
            .iter()
            .map(|size| {
                format!(
                    "{} ({} vCPU, {} MB, ${}/hour)",
                    size["name"].as_str().unwrap_or(""),
                    size["cpuCount"],
                    size["memoryMb"],
                    size["usdPerHour"]
                )
            })
            .collect();
        let sizes: Vec<Value> = self.sizes().iter().map(|size| size["name"].clone()).collect();
        vec![
            spec(
                "list_code_projects",
                "list",
                "The person's code projects: name, size, where the files are kept, and whether a machine is running (state).".into(),
                json!({"archived": {"type": "boolean", "description": "True lists the archived ones instead."}}),
                &[],
                false,
            ),
            spec(
                "create_code_project",
                "create",
                format!(
                    "Make a code project for the person. It costs nothing until opened. size is the machine: {}. home is where the files live between sessions: snapshot (packed into Tara's storage, without node_modules and build output), github (their repository: repo is owner/name, branch defaults to tara, needs the GitHub connector), or pause (the machine is paused as it is, programs and all). Ask the person which they want when they have not said.",
                    prices.join(", ")
                ),
                json!({"name": {"type": "string", "maxLength": 80}, "size": {"type": "string", "enum": sizes}, "home": {"type": "string", "enum": HOMES},
                    "repo": {"type": "string", "maxLength": 200}, "branch": {"type": "string", "maxLength": 100}}),
                &["name", "size", "home"],
                false,
            ),
            spec(
                "open_code_project",
                "open",
                format!(
                    "Start the project's machine with its files in {FOLDER}, for `minutes` (default 5, at most 60), paid by the second from the person's credit at its size's price. Then work in it with the sandbox tools on the sandboxId it gives (list_sandbox_files, read_sandbox_file, edit_sandbox_file, write_sandbox_file, search_sandbox, run_command with cwd {FOLDER}, preview_sandbox for a running server). Save before the time runs out: unsaved work on a stopped machine is lost."
                ),
                json!({"projectId": id, "minutes": {"type": "integer", "minimum": 1, "maximum": 60}}),
                &["projectId"],
                true,
            ),
            spec(
                "save_code_project",
                "save",
                "Keep the open project's work: a new snapshot, or a commit pushed to its GitHub branch (message is the commit message). A paused project needs no saving.".into(),
                json!({"projectId": id, "message": {"type": "string", "maxLength": 200}}),
                &["projectId"],
                false,
            ),
            spec(
                "close_code_project",
                "close",
                "Save the project and let its machine go (paused, for a project kept that way), so it stops costing.".into(),
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "archive_code_project",
                "archive",
                "Archive a project (it is closed first, and a paused machine is let go), or bring one back with archived false.".into(),
                json!({"projectId": id, "archived": {"type": "boolean"}}),
                &["projectId", "archived"],
                true,
            ),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so running it again makes nothing twice.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "list_code_projects" => {
                let input: List = parse(arguments)?;
                json!({"projects": self.list(account, input.archived).await?, "sizes": self.sizes(), "available": self.available()})
            }
            "create_code_project" => {
                let input: Create = parse(arguments)?;
                let new = New {
                    name: &input.name,
                    size: &input.size,
                    home: &input.home,
                    repo: input.repo.as_deref(),
                    branch: input.branch.as_deref(),
                };
                json!(self.create(account, new, once).await?)
            }
            "open_code_project" => {
                let input: Open = parse(arguments)?;
                let project = self.open(account, input.project_id, input.minutes, once).await?;
                json!({"project": project, "sandboxId": project.sandbox_id, "folder": FOLDER})
            }
            "save_code_project" => {
                let input: Save = parse(arguments)?;
                json!(self.save(account, input.project_id, input.message.as_deref()).await?)
            }
            "close_code_project" => {
                let input: One = parse(arguments)?;
                json!(self.close(account, input.project_id).await?)
            }
            "archive_code_project" => {
                let input: Archive = parse(arguments)?;
                json!(self.archive(account, input.project_id, input.archived).await?)
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    #[serde(default)]
    archived: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    name: String,
    size: String,
    home: String,
    repo: Option<String>,
    branch: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Open {
    project_id: Uuid,
    minutes: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Save {
    project_id: Uuid,
    message: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    project_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Archive {
    project_id: Uuid,
    archived: bool,
}
