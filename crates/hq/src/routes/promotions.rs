//! Promotions: credit every member may claim once (`tara_promotions`). Owners make them; staff with
//! `promotions.manage` pause, resume, end early and extend them. Nothing is deleted, and each change has a money
//! row in the audit log. Unspent credit is taken back only at a time members were shown, which may move later and
//! never earlier.
use axum::{
    Json,
    extract::{Extension, Path, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};
use tara_promotions::{STAMP, check_amount, check_claims, time};
use uuid::Uuid;

use super::reason;
use crate::{
    Hq,
    access::Staff,
    audit::{self, Change, Origin},
};

fn none() -> Error {
    Error(StatusCode::NOT_FOUND, "No such promotion".into())
}

pub async fn list(State(hq): State<Hq>) -> Result<Json<Value>> {
    let rows = sqlx::query(
        "SELECT p.id, p.name, p.message, p.amount, p.max_claims, p.claims, p.paused,
                to_char(p.starts_at AT TIME ZONE 'UTC', $1) AS starts_at, to_char(p.ends_at AT TIME ZONE 'UTC', $1) AS ends_at,
                to_char(p.credit_ends_at AT TIME ZONE 'UTC', $1) AS credit_ends_at,
                to_char(p.ended_at AT TIME ZONE 'UTC', $1) AS ended_at, to_char(p.created_at AT TIME ZONE 'UTC', $1) AS created_at,
                CASE WHEN p.ended_at IS NOT NULL OR now() >= p.ends_at THEN 'ended'
                     WHEN p.claims >= p.max_claims THEN 'spent'
                     WHEN p.paused THEN 'paused'
                     WHEN now() < p.starts_at THEN 'scheduled'
                     ELSE 'open' END AS state,
                coalesce((SELECT sum(c.taken_back) FROM core.promotion_claim c WHERE c.promotion_id = p.id), 0)::bigint AS taken_back,
                (SELECT count(*) FROM core.promotion_claim c WHERE c.promotion_id = p.id AND c.claimed_at > now() - interval '24 hours') AS today
         FROM core.promotion p ORDER BY p.created_at DESC LIMIT 100",
    )
    .bind(STAMP)
    .fetch_all(&hq.db)
    .await?;
    let list: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "message": r.get::<String, _>("message"),
                "amount": r.get::<i64, _>("amount"), "max_claims": r.get::<i32, _>("max_claims"), "claims": r.get::<i32, _>("claims"),
                "paused": r.get::<bool, _>("paused"), "state": r.get::<String, _>("state"),
                "starts_at": r.get::<String, _>("starts_at"), "ends_at": r.get::<String, _>("ends_at"),
                "credit_ends_at": r.get::<Option<String>, _>("credit_ends_at"), "ended_at": r.get::<Option<String>, _>("ended_at"),
                "created_at": r.get::<String, _>("created_at"), "taken_back": r.get::<i64, _>("taken_back"),
                "claims_today": r.get::<i64, _>("today"),
            })
        })
        .collect();
    Ok(Json(json!({ "promotions": list })))
}

fn text(value: &str, max: usize, what: &str, empty: bool) -> Result<String> {
    let value = value.trim();
    if (!empty && value.is_empty()) || value.chars().count() > max {
        return Err(bad(&format!("{what} must be {} to {max} characters", if empty { 0 } else { 1 })));
    }
    Ok(value.to_string())
}

#[derive(Deserialize)]
pub struct New {
    name: String,
    #[serde(default)]
    message: String,
    /// Units per member, 1,000 to the dollar.
    amount: i64,
    /// Missing means now.
    starts_at: Option<String>,
    ends_at: String,
    /// When unspent credit is taken back; missing keeps it.
    credit_ends_at: Option<String>,
    max_claims: i32,
    reason: String,
}

pub async fn create(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Json(input): Json<New>,
) -> Result<Json<Value>> {
    let why = reason(&input.reason)?;
    let name = text(&input.name, 80, "The name", false)?;
    let message = text(&input.message, 300, "The message", true)?;
    check_amount(input.amount)?;
    check_claims(input.max_claims)?;
    let starts = input.starts_at.as_deref().map(|value| time(value, "The start")).transpose()?;
    let ends = time(&input.ends_at, "The end")?;
    let credit_ends = input.credit_ends_at.as_deref().map(|value| time(value, "The credit's end")).transpose()?;
    let id = Uuid::new_v4();
    let mut tx = hq.db.begin().await?;
    let ok: bool = sqlx::query_scalar(
        "SELECT coalesce($1::timestamptz, now()) < $2::timestamptz AND $2::timestamptz > now()
                AND ($3::timestamptz IS NULL OR $3::timestamptz >= $2::timestamptz)",
    )
    .bind(&starts)
    .bind(&ends)
    .bind(&credit_ends)
    .fetch_one(&mut *tx)
    .await?;
    if !ok {
        return Err(bad(
            "The end must be after the start and in the future, and the credit cannot end before claiming does",
        ));
    }
    sqlx::query(
        "INSERT INTO core.promotion (id, name, message, amount, starts_at, ends_at, credit_ends_at, max_claims, created_by)
         VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now()), $6::timestamptz, $7::timestamptz, $8, $9)",
    )
    .bind(id)
    .bind(&name)
    .bind(&message)
    .bind(input.amount)
    .bind(&starts)
    .bind(&ends)
    .bind(&credit_ends)
    .bind(input.max_claims)
    .bind(by.user_id)
    .execute(&mut *tx)
    .await?;
    audit::write(
        &mut tx,
        Some(&by),
        &origin,
        Change {
            category: "money",
            action: "promotion.create",
            target: &id.to_string(),
            before: Value::Null,
            after: json!({
                "name": name, "amount": input.amount, "max_claims": input.max_claims,
                "budget": input.amount * i64::from(input.max_claims), "starts_at": starts, "ends_at": ends, "credit_ends_at": credit_ends,
            }),
            reason: why,
        },
    )
    .await?;
    tx.commit().await?;
    tracing::warn!(promotion = %id, amount = input.amount, max_claims = input.max_claims, "HQ made a promotion");
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize)]
pub struct Changing {
    paused: Option<bool>,
    /// Ends claiming now. Credit already given stays until its own end.
    #[serde(default)]
    end: bool,
    ends_at: Option<String>,
    /// Only later: members were told when their credit ends.
    credit_ends_at: Option<String>,
    max_claims: Option<i32>,
    reason: String,
}

pub async fn change(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Path(id): Path<String>,
    Json(input): Json<Changing>,
) -> Result<Json<Value>> {
    let why = reason(&input.reason)?;
    let id: Uuid = id.parse().map_err(|_| none())?;
    let ends = input.ends_at.as_deref().map(|value| time(value, "The end")).transpose()?;
    let credit_ends = input.credit_ends_at.as_deref().map(|value| time(value, "The credit's end")).transpose()?;
    if let Some(max) = input.max_claims {
        check_claims(max)?;
    }
    let mut tx = hq.db.begin().await?;
    let row = sqlx::query(
        "SELECT paused, max_claims, claims, ended_at IS NOT NULL OR now() >= ends_at AS ended,
                to_char(ends_at AT TIME ZONE 'UTC', $2) AS ends_at, to_char(credit_ends_at AT TIME ZONE 'UTC', $2) AS credit_ends_at
         FROM core.promotion WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .bind(STAMP)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(none)?;
    let before = json!({
        "paused": row.get::<bool, _>("paused"), "max_claims": row.get::<i32, _>("max_claims"), "claims": row.get::<i32, _>("claims"),
        "ended": row.get::<bool, _>("ended"), "ends_at": row.get::<String, _>("ends_at"),
        "credit_ends_at": row.get::<Option<String>, _>("credit_ends_at"),
    });
    let ended: bool = row.get("ended");
    if ended && (input.paused.is_some() || input.ends_at.is_some() || input.max_claims.is_some()) {
        return Err(bad("This promotion has ended; only its credit's end can move later"));
    }
    if let Some(max) = input.max_claims {
        let (old, claims): (i32, i32) = (row.get("max_claims"), row.get("claims"));
        if max < claims {
            return Err(bad(&format!("{claims} members have already claimed it")));
        }
        if max > old && !by.owner {
            return Err(Error(StatusCode::FORBIDDEN, "Only an owner can raise a promotion's budget".into()));
        }
    }
    if let Some(ends) = &ends {
        let ok: bool = sqlx::query_scalar(
            "SELECT $2::timestamptz > now() AND $2::timestamptz > p.starts_at
                    AND (coalesce($3::timestamptz, p.credit_ends_at) IS NULL OR coalesce($3::timestamptz, p.credit_ends_at) >= $2::timestamptz)
             FROM core.promotion p WHERE p.id = $1",
        )
        .bind(id)
        .bind(ends)
        .bind(&credit_ends)
        .fetch_one(&mut *tx)
        .await?;
        if !ok {
            return Err(bad("The end must be in the future, after the start, and not after the credit's end"));
        }
    }
    if let Some(credit_ends) = &credit_ends {
        // Members were shown when their credit ends: it may move later, never earlier, and a promotion whose
        // credit never ends cannot be given an end.
        let ok: bool = sqlx::query_scalar(
            "SELECT credit_ends_at IS NOT NULL AND $2::timestamptz >= credit_ends_at AND $2::timestamptz >= coalesce($3::timestamptz, ends_at)
             FROM core.promotion WHERE id = $1",
        )
        .bind(id)
        .bind(credit_ends)
        .bind(&ends)
        .fetch_one(&mut *tx)
        .await?;
        if !ok {
            return Err(bad("The credit's end can only move later"));
        }
    }
    sqlx::query(
        "UPDATE core.promotion SET
            paused = coalesce($2, paused),
            ended_at = CASE WHEN $3 AND ended_at IS NULL THEN now() ELSE ended_at END,
            ends_at = coalesce($4::timestamptz, ends_at),
            credit_ends_at = coalesce($5::timestamptz, credit_ends_at),
            max_claims = coalesce($6, max_claims)
         WHERE id = $1",
    )
    .bind(id)
    .bind(input.paused)
    .bind(input.end)
    .bind(&ends)
    .bind(&credit_ends)
    .bind(input.max_claims)
    .execute(&mut *tx)
    .await?;
    let action = if input.end {
        "promotion.end"
    } else if input.paused == Some(true) {
        "promotion.pause"
    } else if input.paused == Some(false) {
        "promotion.resume"
    } else {
        "promotion.change"
    };
    audit::write(
        &mut tx,
        Some(&by),
        &origin,
        Change {
            category: "money",
            action,
            target: &id.to_string(),
            before,
            after: json!({
                "paused": input.paused, "end": input.end, "ends_at": ends, "credit_ends_at": credit_ends, "max_claims": input.max_claims,
            }),
            reason: why,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "changed": true })))
}
