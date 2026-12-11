//! What is rented or run on the cloud for members: how many machines are live, who holds them, how it moves
//! day by day, and what has gone off (stuck starting, past its end, billing that stopped). Only reads.
use axum::{Extension, Json, extract::State};
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::Result;

use crate::{
    Hq,
    access::{Permission, Staff},
};

/// One kind of thing. The strings are fixed here, never from a request.
struct Kind {
    key: &'static str,
    label: &'static str,
    table: &'static str,
    owner: &'static str,
    /// Not finished: it still holds a machine, a term or a database.
    live: &'static str,
    /// Doing work now: what "active machines" means.
    working: &'static str,
    /// (severity, what is wrong, condition, the time it has been wrong since)
    alerts: &'static [(&'static str, &'static str, &'static str, &'static str)],
}

const KINDS: &[Kind] = &[
    Kind {
        key: "sandboxes",
        label: "Sandboxes",
        table: "core.sandbox",
        owner: "account_id",
        live: "status IN ('starting','running','paused')",
        working: "status = 'running'",
        alerts: &[
            (
                "bad",
                "Running past its end: the clean-up has not stopped it",
                "status = 'running' AND expires_at < now() - interval '10 minutes'",
                "expires_at",
            ),
            (
                "warn",
                "Starting for more than 10 minutes",
                "status = 'starting' AND created_at < now() - interval '10 minutes'",
                "created_at",
            ),
            (
                "warn",
                "Failed to start in the last day",
                "status = 'failed' AND created_at > now() - interval '1 day'",
                "created_at",
            ),
        ],
    },
    Kind {
        key: "servers",
        label: "Servers",
        table: "core.server",
        owner: "account_id",
        live: "status IN ('provisioning','active','suspended','deleting')",
        working: "status = 'active'",
        alerts: &[
            (
                "bad",
                "Past its term and still on: the watch has not suspended it",
                "status = 'active' AND expires_at < now() - interval '1 hour'",
                "expires_at",
            ),
            (
                "bad",
                "Suspended for over 3 days: should be deleted",
                "status = 'suspended' AND suspended_at < now() - interval '3 days 1 hour'",
                "suspended_at",
            ),
            (
                "warn",
                "Making for more than 15 minutes",
                "status = 'provisioning' AND created_at < now() - interval '15 minutes'",
                "created_at",
            ),
            (
                "warn",
                "Deleting for more than an hour",
                "status = 'deleting' AND created_at < now() - interval '1 hour'",
                "created_at",
            ),
            (
                "warn",
                "Failed in the last week",
                "status = 'failed' AND created_at > now() - interval '7 days'",
                "created_at",
            ),
        ],
    },
    Kind {
        key: "storage",
        label: "Storage buckets",
        table: "core.akm_buckets",
        owner: "user_id",
        live: "status IN ('provisioning','active','suspended','deleting')",
        working: "status = 'active'",
        alerts: &[
            (
                "bad",
                "Past its term and still on: the watch has not suspended it",
                "status = 'active' AND expires_at < now() - interval '1 hour'",
                "expires_at",
            ),
            (
                "warn",
                "Making for more than 15 minutes",
                "status = 'provisioning' AND created_at < now() - interval '15 minutes'",
                "created_at",
            ),
            (
                "warn",
                "Deleting for more than an hour",
                "status = 'deleting' AND created_at < now() - interval '1 hour'",
                "created_at",
            ),
            (
                "warn",
                "Failed in the last week",
                "status = 'failed' AND created_at > now() - interval '7 days'",
                "created_at",
            ),
        ],
    },
    Kind {
        key: "databases",
        label: "Databases",
        table: "core.akm_databases",
        owner: "user_id",
        live: "status IN ('creating','active','suspended')",
        working: "status = 'active'",
        alerts: &[
            (
                "bad",
                "Active but not billed for over 3 hours",
                "status = 'active' AND billed_through < now() - interval '3 hours'",
                "billed_through",
            ),
            (
                "warn",
                "Creating for more than 15 minutes",
                "status = 'creating' AND created_at < now() - interval '15 minutes'",
                "created_at",
            ),
            (
                "warn",
                "Failed in the last week",
                "status = 'failed' AND created_at > now() - interval '7 days'",
                "created_at",
            ),
        ],
    },
    Kind {
        key: "runners",
        label: "CI runners",
        table: "core.akm_runner_jobs",
        owner: "user_id",
        live: "status IN ('queued','starting','running')",
        working: "status IN ('starting','running')",
        alerts: &[
            (
                "bad",
                "Running longer than its limit",
                "status = 'running' AND started_at < now() - (max_minutes + 10) * interval '1 minute'",
                "started_at",
            ),
            (
                "warn",
                "Starting for more than 10 minutes",
                "status = 'starting' AND created_at < now() - interval '10 minutes'",
                "created_at",
            ),
            (
                "warn",
                "Waiting in the queue for over 15 minutes",
                "status = 'queued' AND created_at < now() - interval '15 minutes'",
                "created_at",
            ),
            (
                "warn",
                "Failed in the last day",
                "status = 'failed' AND created_at > now() - interval '1 day'",
                "created_at",
            ),
        ],
    },
    Kind {
        key: "code",
        label: "Code projects",
        table: "core.code_project",
        owner: "account_id",
        live: "archived_at IS NULL",
        working: "sandbox_id IN (SELECT id FROM core.sandbox WHERE status = 'running')",
        alerts: &[],
    },
];

pub async fn view(State(hq): State<Hq>, Extension(staff): Extension<Staff>) -> Result<Json<Value>> {
    let named = staff.allows(Permission::SeeAccounts);
    let mut kinds = Vec::new();
    let mut alerts = Vec::new();
    for kind in KINDS {
        let Kind {
            table, owner, live, working, ..
        } = kind;
        let totals = sqlx::query(&format!(
            "SELECT count(*) AS total, count(*) FILTER (WHERE {live}) AS live, count(*) FILTER (WHERE {working}) AS working,
                    count(*) FILTER (WHERE created_at > now() - interval '7 days') AS new_7d,
                    count(DISTINCT {owner}) FILTER (WHERE {live}) AS holders
             FROM {table}"
        ))
        .fetch_one(&hq.db)
        .await?;
        let by_status: Vec<(String, i64)> = if kind.key == "code" {
            Vec::new()
        } else {
            sqlx::query(&format!("SELECT status, count(*) AS n FROM {table} GROUP BY status ORDER BY n DESC"))
                .fetch_all(&hq.db)
                .await?
                .iter()
                .map(|r| (r.get("status"), r.get("n")))
                .collect()
        };
        let days = sqlx::query(&format!(
            "SELECT to_char(d::date, 'YYYY-MM-DD') AS day,
                    (SELECT count(*) FROM {table} t WHERE t.created_at >= d AND t.created_at < d + interval '1 day') AS made
             FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d
             ORDER BY d"
        ))
        .fetch_all(&hq.db)
        .await?;
        let top = sqlx::query(&format!(
            "SELECT t.{owner} AS account, count(*) AS n, u.email, u.name
             FROM {table} t LEFT JOIN public.\"user\" u ON u.id = t.{owner}
             WHERE {live} GROUP BY t.{owner}, u.email, u.name ORDER BY n DESC LIMIT 5"
        ))
        .fetch_all(&hq.db)
        .await?;
        kinds.push(json!({
            "key": kind.key,
            "label": kind.label,
            "total": totals.get::<i64, _>("total"),
            "live": totals.get::<i64, _>("live"),
            "working": totals.get::<i64, _>("working"),
            "new7d": totals.get::<i64, _>("new_7d"),
            "holders": totals.get::<i64, _>("holders"),
            "byStatus": by_status.iter().map(|(s, n)| json!({ "status": s, "count": n })).collect::<Vec<_>>(),
            "daily": days.iter().map(|r| json!({ "day": r.get::<String, _>("day"), "made": r.get::<i64, _>("made") })).collect::<Vec<_>>(),
            "top": top.iter().map(|r| json!({
                "account": r.get::<uuid::Uuid, _>("account"),
                "count": r.get::<i64, _>("n"),
                "name": if named { json!(r.get::<Option<String>, _>("name")) } else { Value::Null },
                "email": if named { json!(r.get::<Option<String>, _>("email")) } else { Value::Null },
            })).collect::<Vec<_>>(),
        }));
        for (severity, what, condition, since) in kind.alerts {
            let row = sqlx::query(&format!("SELECT count(*) AS n, min({since})::text AS since FROM {table} WHERE {condition}"))
                .fetch_one(&hq.db)
                .await?;
            let n: i64 = row.get("n");
            if n > 0 {
                alerts.push(json!({ "severity": severity, "kind": kind.key, "label": kind.label, "what": what, "count": n, "since": row.get::<Option<String>, _>("since") }));
            }
        }
    }
    // Bad ones first.
    alerts.sort_by_key(|a| a["severity"] != json!("bad"));
    Ok(Json(json!({ "kinds": kinds, "alerts": alerts })))
}
