//! The record of who changed what. Rows are only ever added.
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use tara_db::Result;

use crate::access::Staff;

/// Where a request came from, kept with what it changed.
#[derive(Clone, Debug, Default)]
pub struct Origin {
    pub request_id: Option<String>,
    pub address: Option<String>,
}

pub struct Change<'a> {
    pub category: &'a str,
    pub action: &'a str,
    pub target: &'a str,
    pub before: Value,
    pub after: Value,
    pub reason: &'a str,
}

/// Saved with the change it describes: if this fails, the change is not made. No `staff` means a command run
/// on the server.
pub async fn write(tx: &mut Transaction<'_, Postgres>, staff: Option<&Staff>, origin: &Origin, change: Change<'_>) -> Result<()> {
    sqlx::query(
        "INSERT INTO core.audit (actor_id, actor_email, role, category, action, target, before, after, reason, request_id, address)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    )
    .bind(staff.map(|s| s.user_id))
    .bind(staff.map_or("server command", |s| s.email.as_str()))
    .bind(staff.map_or_else(|| "server".to_string(), Staff::title))
    .bind(change.category)
    .bind(change.action)
    .bind(change.target)
    .bind(change.before)
    .bind(change.after)
    .bind(change.reason)
    .bind(&origin.request_id)
    .bind(&origin.address)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// The newest rows, older than `before` when paging.
pub async fn list(db: &PgPool, category: Option<&str>, before: Option<i64>) -> Result<Value> {
    let rows = sqlx::query(
        "SELECT id, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS at, actor_email, role, category,
                action, target, before, after, reason, request_id, address
         FROM core.audit WHERE ($1::text IS NULL OR category = $1) AND ($2::bigint IS NULL OR id < $2)
         ORDER BY id DESC LIMIT 100",
    )
    .bind(category)
    .bind(before)
    .fetch_all(db)
    .await?;
    let entries: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<i64, _>("id"), "at": r.get::<String, _>("at"), "actor": r.get::<String, _>("actor_email"),
                "role": r.get::<String, _>("role"), "category": r.get::<String, _>("category"), "action": r.get::<String, _>("action"),
                "target": r.get::<String, _>("target"), "before": r.get::<Option<Value>, _>("before"),
                "after": r.get::<Option<Value>, _>("after"), "reason": r.get::<String, _>("reason"),
                "request_id": r.get::<Option<String>, _>("request_id"), "address": r.get::<Option<String>, _>("address"),
            })
        })
        .collect();
    Ok(json!({ "entries": entries }))
}
