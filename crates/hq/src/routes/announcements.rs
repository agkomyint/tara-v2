//! Announcements every member sees (`core.akm_announcements`, shown as a bar on the main site). HQ posts them and
//! ends them early; nothing is deleted, and each change has an audit row.
use axum::{
    Json,
    extract::{Extension, Path, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    Hq,
    access::Staff,
    audit::{self, Change, Origin},
};

const KINDS: [&str; 3] = ["news", "release", "maintenance"];

pub async fn list(State(hq): State<Hq>) -> Result<Json<Value>> {
    let rows = sqlx::query(
        "SELECT id, kind, title, body,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created,
                to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS expires,
                expires_at IS NULL OR expires_at > now() AS live
         FROM core.akm_announcements ORDER BY created_at DESC LIMIT 100",
    )
    .fetch_all(&hq.db)
    .await?;
    let list: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"), "kind": r.get::<String, _>("kind"), "title": r.get::<String, _>("title"),
                "body": r.get::<String, _>("body"), "created": r.get::<String, _>("created"),
                "expires": r.get::<Option<String>, _>("expires"), "live": r.get::<bool, _>("live"),
            })
        })
        .collect();
    Ok(Json(json!({ "announcements": list })))
}

#[derive(Deserialize)]
pub struct New {
    kind: Option<String>,
    title: String,
    body: String,
    /// Shown for this many days, or until ended.
    days: Option<i32>,
    /// Why, as written in HQ's change dialog; kept in the log.
    #[serde(default)]
    reason: String,
}

#[derive(Deserialize, Default)]
pub struct End {
    #[serde(default)]
    reason: String,
}

fn why(reason: &str, fallback: &'static str) -> String {
    let reason: String = reason.trim().chars().take(500).collect();
    if reason.is_empty() { fallback.into() } else { reason }
}

fn text(value: &str, max: usize, what: &str) -> Result<String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max {
        return Err(bad(&format!("{what} must be 1 to {max} characters")));
    }
    Ok(value.to_string())
}

pub async fn post(State(hq): State<Hq>, Extension(by): Extension<Staff>, Extension(origin): Extension<Origin>, Json(input): Json<New>) -> Result<Json<Value>> {
    let title = text(&input.title, 120, "The title")?;
    let body = text(&input.body, 2000, "The message")?;
    let kind = input.kind.unwrap_or_else(|| "news".into());
    if !KINDS.contains(&kind.as_str()) {
        return Err(bad("The kind is news, release or maintenance"));
    }
    if input.days.is_some_and(|days| !(1..=365).contains(&days)) {
        return Err(bad("Show it for 1 to 365 days, or until it is ended"));
    }
    let id = Uuid::new_v4();
    let mut tx = hq.db.begin().await?;
    sqlx::query(
        "INSERT INTO core.akm_announcements (id, kind, title, body, expires_at)
         VALUES ($1, $2, $3, $4, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(days => $5::int) END)",
    )
    .bind(id)
    .bind(&kind)
    .bind(&title)
    .bind(&body)
    .bind(input.days)
    .execute(&mut *tx)
    .await?;
    audit::write(
        &mut tx,
        Some(&by),
        &origin,
        Change {
            category: "content",
            action: "announcement.post",
            target: &id.to_string(),
            before: Value::Null,
            after: json!({ "kind": kind, "title": title, "days": input.days }),
            reason: &why(&input.reason, "announcement"),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

/// Ends it now: members stop seeing it, and it stays in the list.
pub async fn end(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Path(id): Path<String>,
    Json(input): Json<End>,
) -> Result<Json<Value>> {
    let id: Uuid = id.parse().map_err(|_| Error(StatusCode::NOT_FOUND, "No such announcement".into()))?;
    let mut tx = hq.db.begin().await?;
    let title: Option<String> = sqlx::query_scalar(
        "UPDATE core.akm_announcements SET expires_at = now()
         WHERE id = $1 AND (expires_at IS NULL OR expires_at > now()) RETURNING title",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(title) = title else {
        return Err(Error(StatusCode::NOT_FOUND, "No such announcement, or it has already ended".into()));
    };
    audit::write(
        &mut tx,
        Some(&by),
        &origin,
        Change {
            category: "content",
            action: "announcement.end",
            target: &id.to_string(),
            before: json!({ "live": true }),
            after: json!({ "live": false, "title": title }),
            reason: &why(&input.reason, "announcement ended"),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ended": true })))
}
