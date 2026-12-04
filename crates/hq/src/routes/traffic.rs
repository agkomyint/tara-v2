//! Numbers: the home page, and requests by model.
use axum::{
    Json,
    extract::{Extension, State},
};
use serde_json::{Map, Value, json};
use sqlx::Row;
use tara_db::Result;

use crate::{
    Hq,
    access::{Permission, Staff},
};

/// Only the numbers the person may see.
pub async fn overview(State(hq): State<Hq>, Extension(staff): Extension<Staff>) -> Result<Json<Value>> {
    let mut out = Map::new();
    if staff.allows(Permission::SeeAccounts) {
        let row = sqlx::query(
            "SELECT count(*) AS accounts, count(*) FILTER (WHERE u.created_at > now() - interval '7 days') AS new,
                    (SELECT count(*) FROM core.account WHERE NOT active) AS off,
                    (SELECT coalesce(sum(paid), 0)::bigint FROM core.wallet) AS paid
             FROM public.\"user\" u",
        )
        .fetch_one(&hq.db)
        .await?;
        out.insert(
            "accounts".into(),
            json!({ "total": row.get::<i64, _>("accounts"), "new_7d": row.get::<i64, _>("new"), "off": row.get::<i64, _>("off") }),
        );
        out.insert("paid_outstanding".into(), json!(row.get::<i64, _>("paid")));
    }
    if staff.allows(Permission::SeeTraffic) {
        let row = sqlx::query(
            "SELECT count(*) AS requests, count(*) FILTER (WHERE status >= 400 OR error IS NOT NULL) AS failed,
                    coalesce(sum(cost), 0)::bigint AS spend,
                    coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms), 0)::bigint AS p95_ms,
                    (SELECT count(*) FROM core.operation WHERE status = 'held') AS open_holds
             FROM core.generation WHERE created_at > now() - interval '24 hours'",
        )
        .fetch_one(&hq.db)
        .await?;
        out.insert(
            "day".into(),
            json!({
                "requests": row.get::<i64, _>("requests"), "failed": row.get::<i64, _>("failed"), "spend": row.get::<i64, _>("spend"),
                "p95_ms": row.get::<i64, _>("p95_ms"), "open_holds": row.get::<i64, _>("open_holds"),
            }),
        );
    }
    Ok(Json(Value::Object(out)))
}

/// The last 24 hours per model and provider, and this copy's tool calls.
pub async fn traffic(State(hq): State<Hq>) -> Result<Json<Value>> {
    let rows = sqlx::query(
        "SELECT model, coalesce(provider, 'none') AS provider, count(*) AS requests,
                count(*) FILTER (WHERE status >= 400 OR error IS NOT NULL) AS failed,
                count(*) FILTER (WHERE attempts > 1) AS fell_back,
                coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms), 0)::bigint AS p95_ms,
                coalesce(sum(cost), 0)::bigint AS cost
         FROM core.generation WHERE created_at > now() - interval '24 hours'
         GROUP BY 1, 2 ORDER BY requests DESC LIMIT 200",
    )
    .fetch_all(&hq.db)
    .await?;
    let models: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "model": r.get::<String, _>("model"), "provider": r.get::<String, _>("provider"),
                "requests": r.get::<i64, _>("requests"), "failed": r.get::<i64, _>("failed"),
                "fell_back": r.get::<i64, _>("fell_back"), "p95_ms": r.get::<i64, _>("p95_ms"), "cost": r.get::<i64, _>("cost"),
            })
        })
        .collect();
    Ok(Json(json!({ "models": models, "tools": (hq.tools)() })))
}
