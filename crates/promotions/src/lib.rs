//! Promotions: credit HQ offers every member (`core.promotion`, `0046_promotions.sql`), such as a launch credit.
//!
//! - Staff make and control them in HQ (`tara_hq`); this crate holds the rules both sides share.
//! - A member claims one once, signed in (no API key), with an account that is on. The claim, the count against
//!   the budget and the grant are one transaction, so the budget is never passed and nothing is given twice.
//! - The credit is ordinary paid credit. When `credit_ends_at` passes, `watch` takes back what is left of it;
//!   spending counts against the promotion first, so a member's own credit is never taken.
#![forbid(unsafe_code)]

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_auth::Auth;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

/// $100 to one member from one promotion. Also checked by the table.
pub const MAX_AMOUNT: i64 = 100_000;
/// Members one promotion may reach. Also checked by the table.
pub const MAX_CLAIMS: i32 = 1_000_000;
/// How long the watch sleeps between rounds, and how many claims it ends in one.
const WATCH_EVERY: Duration = Duration::from_secs(300);
const WATCH_BATCH: i64 = 200;

pub const STAMP: &str = "YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"";

/// The wallet key of a promotion's grant to one member.
pub fn grant_key(promotion: Uuid) -> String {
    format!("promo:{promotion}")
}

/// The wallet key of taking back what is left of it.
pub fn expiry_key(promotion: Uuid) -> String {
    format!("promo-end:{promotion}")
}

/// A time HQ sent: RFC 3339 with its offset, so no zone is guessed. Postgres reads it.
pub fn time(value: &str, what: &str) -> Result<String> {
    let value = value.trim();
    let offset = value.ends_with('Z') || value.get(19..).is_some_and(|rest| rest.contains('+') || rest.contains('-'));
    if value.len() < 20 || value.len() > 40 || value.as_bytes().get(10) != Some(&b'T') || !offset {
        return Err(bad(&format!("{what} must be a time with its offset, like 2027-01-01T00:00:00Z")));
    }
    Ok(value.to_string())
}

pub fn check_amount(amount: i64) -> Result<()> {
    if !(1..=MAX_AMOUNT).contains(&amount) {
        return Err(bad("A promotion gives each member between $0.001 and $100"));
    }
    Ok(())
}

pub fn check_claims(max: i32) -> Result<()> {
    if !(1..=MAX_CLAIMS).contains(&max) {
        return Err(bad("A promotion reaches 1 to 1,000,000 members"));
    }
    Ok(())
}

#[derive(Clone)]
pub struct Promotions {
    pub db: PgPool,
    pub auth: Auth,
}

pub fn router(promotions: Promotions) -> Router {
    Router::new()
        .route("/v1/promotions", get(list))
        .route("/v1/promotions/{id}/claim", post(claim))
        .with_state(promotions)
}

fn none() -> Error {
    Error(StatusCode::NOT_FOUND, "No such promotion, or it is not open".into())
}

/// Open promotions, and the ones this member claimed whose credit has not ended. Signed in only.
async fn list(State(p): State<Promotions>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = p.auth.session(&headers).await?;
    let rows = sqlx::query(
        "SELECT p.id, p.name, p.message, p.amount,
                to_char(p.ends_at AT TIME ZONE 'UTC', $2) AS ends_at,
                to_char(p.credit_ends_at AT TIME ZONE 'UTC', $2) AS credit_ends_at,
                to_char(c.claimed_at AT TIME ZONE 'UTC', $2) AS claimed_at,
                (NOT p.paused AND p.ended_at IS NULL AND now() >= p.starts_at AND now() < p.ends_at AND p.claims < p.max_claims) AS open
         FROM core.promotion p
         LEFT JOIN core.promotion_claim c ON c.promotion_id = p.id AND c.account_id = $1
         WHERE (c.account_id IS NULL AND NOT p.paused AND p.ended_at IS NULL AND now() >= p.starts_at AND now() < p.ends_at
                AND p.claims < p.max_claims)
            OR (c.account_id IS NOT NULL AND c.expired_at IS NULL)
         ORDER BY p.starts_at DESC LIMIT 20",
    )
    .bind(user.id)
    .bind(STAMP)
    .fetch_all(&p.db)
    .await?;
    let list: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "message": r.get::<String, _>("message"),
                "amount": r.get::<i64, _>("amount"), "ends_at": r.get::<String, _>("ends_at"),
                "credit_ends_at": r.get::<Option<String>, _>("credit_ends_at"),
                "claimed_at": r.get::<Option<String>, _>("claimed_at"), "open": r.get::<bool, _>("open"),
            })
        })
        .collect();
    Ok(Json(json!({ "promotions": list })))
}

/// Claims one for the signed-in member. A second claim adds nothing and says so.
async fn claim(State(p): State<Promotions>, headers: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let user = p.auth.session(&headers).await?;
    let id: Uuid = id.parse().map_err(|_| none())?;
    let mut tx = p.db.begin().await?;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    let active: bool = sqlx::query_scalar("SELECT active FROM core.account WHERE id = $1")
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await?;
    if !active {
        return Err(Error(StatusCode::FORBIDDEN, "This account is turned off".into()));
    }
    // One member's claims queue up, so a repeated click finds the first one.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 520117))")
        .bind(format!("{id}:{}", user.id))
        .execute(&mut *tx)
        .await?;
    let had = sqlx::query("SELECT amount FROM core.promotion_claim WHERE promotion_id = $1 AND account_id = $2")
        .bind(id)
        .bind(user.id)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(row) = had {
        return Ok(Json(json!({ "claimed": false, "amount": row.get::<i64, _>("amount") })));
    }
    // Counting against the budget is the check: no row means closed, paused, ended or spent.
    let amount: i64 = sqlx::query_scalar(
        "UPDATE core.promotion SET claims = claims + 1
         WHERE id = $1 AND NOT paused AND ended_at IS NULL AND now() >= starts_at AND now() < ends_at AND claims < max_claims
         RETURNING amount",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(none)?;
    sqlx::query("INSERT INTO core.promotion_claim (promotion_id, account_id, amount) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(user.id)
        .bind(amount)
        .execute(&mut *tx)
        .await?;
    if !tara_wallet::grant_in(&mut tx, user.id, amount, &grant_key(id), "promotion").await? {
        // The wallet already holds this grant: nothing more is given.
        return Ok(Json(json!({ "claimed": false, "amount": amount })));
    }
    tx.commit().await?;
    tracing::info!(promotion = %id, amount, "promotion claimed");
    Ok(Json(json!({ "claimed": true, "amount": amount })))
}

/// Takes back what is left of promotion credit whose time has ended. Runs on every core copy; each claim is
/// locked and rechecked, so two copies never take twice.
pub async fn watch(db: PgPool) {
    loop {
        if let Err(error) = expire(&db).await {
            tracing::warn!(error = %error.1, "promotion watch failed");
        }
        tokio::time::sleep(WATCH_EVERY).await;
    }
}

pub async fn expire(db: &PgPool) -> Result<usize> {
    let due = sqlx::query(
        "SELECT c.promotion_id, c.account_id, c.amount FROM core.promotion_claim c
         JOIN core.promotion p ON p.id = c.promotion_id
         WHERE c.expired_at IS NULL AND p.credit_ends_at IS NOT NULL AND p.credit_ends_at <= now() LIMIT $1",
    )
    .bind(WATCH_BATCH)
    .fetch_all(db)
    .await?;
    let mut done = 0;
    for row in due {
        let (promotion, account, amount): (Uuid, Uuid, i64) = (row.get("promotion_id"), row.get("account_id"), row.get("amount"));
        let mut tx = db.begin().await?;
        let still: Option<i32> = sqlx::query_scalar(
            "SELECT 1 FROM core.promotion_claim c JOIN core.promotion p ON p.id = c.promotion_id
             WHERE c.promotion_id = $1 AND c.account_id = $2 AND c.expired_at IS NULL AND p.credit_ends_at <= now()
             FOR UPDATE OF c SKIP LOCKED",
        )
        .bind(promotion)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?;
        if still.is_none() {
            continue;
        }
        let taken = tara_wallet::take_back_in(&mut tx, account, amount, &grant_key(promotion), &expiry_key(promotion), "promotion_end").await?;
        sqlx::query("UPDATE core.promotion_claim SET expired_at = now(), taken_back = $3 WHERE promotion_id = $1 AND account_id = $2")
            .bind(promotion)
            .bind(account)
            .bind(taken)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        done += 1;
    }
    if done > 0 {
        tracing::info!(claims = done, "promotion credit ended");
    }
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_need_an_offset() {
        assert!(time("2027-01-01T00:00:00Z", "End").is_ok());
        assert!(time("2027-01-01T07:00:00+07:00", "End").is_ok());
        assert!(time("2027-01-01T00:00:00", "End").is_err());
        assert!(time("2027-01-01", "End").is_err());
        assert!(time("soon", "End").is_err());
    }

    #[test]
    fn amounts_and_budgets_are_capped() {
        assert!(check_amount(15_000).is_ok());
        assert!(check_amount(0).is_err());
        assert!(check_amount(MAX_AMOUNT + 1).is_err());
        assert!(check_claims(1).is_ok());
        assert!(check_claims(0).is_err());
        assert!(check_claims(MAX_CLAIMS + 1).is_err());
    }

    #[test]
    fn keys_are_per_promotion() {
        let id = Uuid::nil();
        assert_ne!(grant_key(id), expiry_key(id));
    }
}
