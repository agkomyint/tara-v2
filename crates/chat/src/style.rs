//! How a person wants their chat threads shown. The spec every app shares says what is allowed and what the default
//! is; only the person's own choices are saved, so a new field reaches everyone with its default.
use std::sync::LazyLock;

use serde_json::{Map, Value};
use sqlx::PgPool;
use tara_db::{Result, bad};
use uuid::Uuid;

static SPEC: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("../../../packages/sdk/src/thread-style.json")).expect("thread-style.json"));

fn allowed(key: &str, value: &Value) -> bool {
    SPEC["fields"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|field| field["key"] == key && field["values"].as_array().into_iter().flatten().any(|choice| &choice["value"] == value))
}

/// The default with the person's choices over it. A saved choice the spec no longer allows is left out.
fn whole(saved: Option<Value>) -> Value {
    let default = SPEC["presets"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|preset| preset["id"] == SPEC["defaultPreset"])
        .expect("the default preset");
    let mut style = default["style"].as_object().expect("a style").clone();
    for (key, value) in saved.as_ref().and_then(Value::as_object).into_iter().flatten() {
        if allowed(key, value) {
            style.insert(key.clone(), value.clone());
        }
    }
    Value::Object(style)
}

pub async fn read(db: &PgPool, account: Uuid) -> Result<Value> {
    let saved = sqlx::query_scalar("SELECT style FROM core.chat_style WHERE account_id = $1")
        .bind(account)
        .fetch_optional(db)
        .await?;
    Ok(whole(saved))
}

/// Keeps the given fields and leaves the others as they were.
pub async fn save(db: &PgPool, account: Uuid, changes: Map<String, Value>) -> Result<Value> {
    if let Some((key, _)) = changes.iter().find(|(key, value)| !allowed(key, value)) {
        let key: String = key.chars().take(40).collect();
        return Err(bad(&format!("\"{key}\" cannot be set to that")));
    }
    let saved = sqlx::query_scalar(
        "INSERT INTO core.chat_style AS kept (account_id, style) VALUES ($1, $2) \
         ON CONFLICT (account_id) DO UPDATE SET style = kept.style || excluded.style, updated_at = now() RETURNING style",
    )
    .bind(account)
    .bind(Value::Object(changes))
    .fetch_one(db)
    .await?;
    Ok(whole(Some(saved)))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn every_preset_is_whole_and_allowed() {
        let fields = SPEC["fields"].as_array().unwrap().len();
        for preset in SPEC["presets"].as_array().unwrap() {
            let style = preset["style"].as_object().unwrap();
            assert_eq!(style.len(), fields, "{preset}");
            assert!(style.iter().all(|(key, value)| allowed(key, value)), "{preset}");
        }
        assert_eq!(whole(Some(json!({"tools": "off", "gone": true, "textSize": "huge"})))["textSize"], "m");
        assert_eq!(whole(Some(json!({"tools": "off"})))["tools"], "off");
    }
}
