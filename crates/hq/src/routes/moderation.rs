//! What members posted that others reported or that is hidden: reviews (`core.review`) and projects (`core.project`).
//! Staff hide, restore, or clear the reports on one; nothing is deleted, and each change has an audit row. A restore or
//! a clear starts the report count again, so the same old reports do not hide it straight back.
use axum::{
    Json,
    extract::{Extension, Path, Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use super::reason;
use crate::{
    Hq,
    access::{Permission, Staff},
    audit::{self, Change, Origin},
};

#[derive(Deserialize)]
pub struct Show {
    show: Option<String>,
}

pub async fn list(State(hq): State<Hq>, Extension(staff): Extension<Staff>, Query(show): Query<Show>) -> Result<Json<Value>> {
    let hidden = show.show.as_deref() == Some("hidden");
    let named = staff.allows(Permission::SeeAccounts);
    let rows = sqlx::query(
        "WITH item AS (
             SELECT 'review' AS kind, x.id, x.title, x.body AS text, NULL::text AS url, x.status, x.author_id AS author,
                    x.updated_at, x.reports_cleared_at AS cleared
             FROM core.review x WHERE x.status IN ('live', 'hidden')
             UNION ALL
             SELECT 'project', p.id, p.title, p.summary, p.url, p.status, p.account_id, p.updated_at, p.reports_cleared_at
             FROM core.project p WHERE p.status IN ('live', 'hidden')
         ), report AS (
             SELECT review_id AS id, reason, created_at FROM core.review_report
             UNION ALL
             SELECT project_id, reason, created_at FROM core.project_report
         )
         SELECT i.kind, i.id, i.title, left(i.text, 600) AS text, i.url, i.status, i.author::text AS author, u.name, u.email,
                to_char(i.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated,
                c.reports, c.reasons
         FROM item i
         LEFT JOIN public.\"user\" u ON u.id = i.author
         CROSS JOIN LATERAL (
             SELECT count(*) AS reports,
                    coalesce(jsonb_agg(left(f.reason, 300) ORDER BY f.created_at DESC) FILTER (WHERE f.reason <> ''), '[]') AS reasons
             FROM report f WHERE f.id = i.id AND (i.cleared IS NULL OR f.created_at > i.cleared)
         ) c
         WHERE CASE WHEN $1 THEN i.status = 'hidden' ELSE i.status = 'live' AND c.reports > 0 END
         ORDER BY c.reports DESC, i.updated_at DESC LIMIT 100",
    )
    .bind(hidden)
    .fetch_all(&hq.db)
    .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let mut author = json!({ "id": r.get::<String, _>("author") });
            if named {
                author["name"] = json!(r.get::<Option<String>, _>("name"));
                author["email"] = json!(r.get::<Option<String>, _>("email"));
            }
            json!({
                "kind": r.get::<String, _>("kind"), "id": r.get::<Uuid, _>("id"), "title": r.get::<String, _>("title"),
                "text": r.get::<String, _>("text"), "url": r.get::<Option<String>, _>("url"), "status": r.get::<String, _>("status"),
                "author": author, "updated": r.get::<String, _>("updated"),
                "reports": r.get::<i64, _>("reports"), "reasons": r.get::<Value, _>("reasons"),
            })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize, Default)]
pub struct Why {
    #[serde(default)]
    reason: String,
}

pub async fn act(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Path((kind, id, action)): Path<(String, String, String)>,
    Json(input): Json<Why>,
) -> Result<Json<Value>> {
    let missing = || Error(StatusCode::NOT_FOUND, "Nothing to change there".into());
    let table = match kind.as_str() {
        "review" => "core.review",
        "project" => "core.project",
        _ => return Err(missing()),
    };
    let id: Uuid = id.parse().map_err(|_| missing())?;
    // Each moves from one status only, so a second press or an archived post changes nothing.
    let (set, from, to) = match action.as_str() {
        "hide" => ("status = 'hidden'", "live", "hidden"),
        "restore" => ("status = 'live', reports_cleared_at = now()", "hidden", "live"),
        "clear" => ("reports_cleared_at = now()", "live", "live"),
        _ => return Err(missing()),
    };
    let reason = reason(&input.reason)?;
    let mut tx = hq.db.begin().await?;
    let title: Option<String> = sqlx::query_scalar(&format!(
        "UPDATE {table} SET {set}, updated_at = now() WHERE id = $1 AND status = $2 RETURNING title"
    ))
    .bind(id)
    .bind(from)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(title) = title else { return Err(missing()) };
    audit::write(
        &mut tx,
        Some(&by),
        &origin,
        Change {
            category: "content",
            action: &format!("{kind}.{action}"),
            target: &id.to_string(),
            before: json!({ "status": from }),
            after: json!({ "status": to, "title": title }),
            reason,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "status": to })))
}
