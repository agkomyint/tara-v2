//! The archive's actions: what Tara does as tools and programs do at `/v1/apps/crafts`. All of them only read.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::Crafts;

pub struct Spec {
    pub name: &'static str,
    /// Its name in the app's actions: `tara crafts <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: &'static str, properties: Value, required: &[&str]) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first: false,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    #[serde(default)]
    query: String,
    country: Option<String>,
    #[serde(default = "page")]
    limit: i64,
    #[serde(default)]
    offset: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    id: String,
}

const fn page() -> i64 {
    20
}

impl Crafts {
    pub fn specs(&self) -> Vec<Spec> {
        vec![
            spec(
                "crafts_countries",
                "countries",
                "The countries in the ASEAN crafts archive and how many traditional crafts each has.",
                json!({}),
                &[],
            ),
            spec(
                "crafts_search",
                "search",
                "Search the ASEAN crafts archive (80 traditional crafts of 11 countries). Every word must match the craft's name, its country, or a picture's title or description. With no query, all of them (or one country's).",
                json!({
                    "query": {"type": "string", "maxLength": 200},
                    "country": {"type": "string", "maxLength": 40},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 80},
                    "offset": {"type": "integer", "minimum": 0},
                }),
                &[],
            ),
            spec(
                "crafts_read",
                "read",
                "One craft of the archive: its Wikimedia Commons pictures with author and licence, and its ranked sources with a short extract each. Credit a picture's author and licence wherever it is shown.",
                json!({"id": {"type": "string", "maxLength": 43}}),
                &["id"],
            ),
        ]
    }

    /// Nobody's own data is in the archive, so who asks changes nothing.
    pub async fn run(&self, _account: Uuid, name: &str, arguments: Value) -> Result<Value> {
        match name {
            "crafts_countries" => self.countries().await,
            "crafts_search" => {
                let input: Search = parse(arguments)?;
                if !(1..=80).contains(&input.limit) || input.offset < 0 || input.query.len() > 200 {
                    return Err(bad("limit is 1 to 80, offset at least 0, and query at most 200 characters"));
                }
                self.search(&input.query, input.country.as_deref(), input.limit, input.offset).await
            }
            "crafts_read" => self.read(&parse::<Read>(arguments)?.id).await,
            _ => Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        }
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}
