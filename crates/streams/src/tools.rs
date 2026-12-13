//! The actions of the Live app: what Tara does as tools and programs do at `/v1/apps/live`, and screens too. A pass
//! to publish or watch, and a replay link, are keys, so only `/v1/live/{id}/...` gives them, never a model.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use crate::{Streams, rules};

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: String,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: &str, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description: description.into(),
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct New {
    title: String,
    #[serde(default = "members")]
    visibility: String,
}

fn members() -> String {
    "members".into()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct One {
    id: Uuid,
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| Error(StatusCode::BAD_REQUEST, format!("Those arguments do not fit: {error}")))
}

impl Streams {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"id": {"type": "string", "format": "uuid"}});
        vec![
            spec(
                "start_stream",
                "start",
                "Make a live stream the person can broadcast from their phone camera or screen. Give them its path (/live/ and the id): they open it, press Go live, and it is recorded as a small MP4 they can replay. Private by default; members lets any signed-in member watch.",
                json!({
                    "title": {"type": "string", "maxLength": rules::MAX_TITLE},
                    "visibility": {"type": "string", "enum": ["members", "private"]},
                }),
                &["title"],
                false,
            ),
            spec(
                "list_streams",
                "list",
                "The person's streams and recordings, what members are streaming now, and replays made for members.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "get_stream",
                "get",
                "One stream: its state (created, live, ending, ready, failed), length and size.",
                id.clone(),
                &["id"],
                false,
            ),
            spec(
                "end_stream",
                "end",
                "Stop a live stream. Its recording finishes and can be replayed shortly after.",
                id.clone(),
                &["id"],
                true,
            ),
            spec(
                "archive_stream",
                "archive",
                "Take a finished recording off the person's list and out of their storage allowance. It is kept, never deleted.",
                id,
                &["id"],
                true,
            ),
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        match name {
            "start_stream" => {
                let input: New = parse(arguments)?;
                let stream = self.start(account, &input.title, &input.visibility, once).await?;
                Ok(json!({"stream": stream, "path": format!("/live/{}", stream.id)}))
            }
            "list_streams" => {
                let _: Value = parse(arguments)?;
                self.list(account).await
            }
            "get_stream" => {
                let input: One = parse(arguments)?;
                Ok(json!({"stream": self.find(account, input.id).await?.0}))
            }
            "end_stream" => {
                let input: One = parse(arguments)?;
                Ok(json!({"stream": self.end(account, input.id).await?}))
            }
            "archive_stream" => {
                let input: One = parse(arguments)?;
                self.archive(account, input.id).await?;
                Ok(json!({"archived": input.id}))
            }
            _ => Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        }
    }
}
