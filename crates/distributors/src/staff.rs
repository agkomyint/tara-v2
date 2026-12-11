//! What HQ does with distributors, inside HQ's transaction so its audit row is saved with the change or not at all.
//! HQ checks who may call; this checks what may change.
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{AT, MAX_DISCOUNT_BPS, duplicate, ensure_account, not_found, text};

fn discount(bps: i32) -> Result<i32> {
    if !(0..=MAX_DISCOUNT_BPS).contains(&bps) {
        return Err(bad("A discount is 0 to 800 basis points (0% to 8%)"));
    }
    Ok(bps)
}

/// Applications waiting and lately decided, distributors with their stock, and purchases waiting and lately decided.
pub async fn overview(db: &PgPool, named: bool) -> Result<Value> {
    let applications = sqlx::query(&format!(
        "SELECT a.id, a.account_id, a.name, a.contact, a.business, a.volume, a.status, a.note, u.email,
                to_char(a.created_at AT TIME ZONE 'UTC', {AT}) AS created
         FROM core.distributor_application a LEFT JOIN public.\"user\" u ON u.id = a.account_id
         WHERE a.status = 'pending' OR a.reviewed_at > now() - interval '30 days'
         ORDER BY a.status = 'pending' DESC, a.created_at DESC LIMIT 100"
    ))
    .fetch_all(db)
    .await?;
    let distributors = sqlx::query(&format!(
        "SELECT d.account_id, d.name, d.discount_bps, d.active, coalesce(w.stock, 0) AS stock, u.email,
                (SELECT coalesce(sum(amount), 0)::bigint FROM core.stock_purchase p WHERE p.account_id = d.account_id AND p.status = 'approved') AS bought,
                (SELECT coalesce(sum(amount), 0)::bigint FROM core.distributor_transfer t WHERE t.account_id = d.account_id) AS sent,
                (SELECT coalesce(sum(amount), 0)::bigint FROM core.voucher v WHERE v.account_id = d.account_id AND v.status = 'redeemed') AS redeemed,
                (SELECT coalesce(sum(amount), 0)::bigint FROM core.voucher v WHERE v.account_id = d.account_id AND v.status = 'active') AS in_vouchers,
                to_char(d.created_at AT TIME ZONE 'UTC', {AT}) AS created
         FROM core.distributor d LEFT JOIN core.wallet w ON w.account_id = d.account_id
         LEFT JOIN public.\"user\" u ON u.id = d.account_id ORDER BY d.created_at DESC LIMIT 500"
    ))
    .fetch_all(db)
    .await?;
    let purchases = sqlx::query(&format!(
        "SELECT p.id, p.account_id, d.name, p.amount, p.price, p.discount_bps, p.method, p.reference, p.status, p.note,
                to_char(p.created_at AT TIME ZONE 'UTC', {AT}) AS created
         FROM core.stock_purchase p JOIN core.distributor d ON d.account_id = p.account_id
         WHERE p.status = 'pending' OR p.reviewed_at > now() - interval '30 days'
         ORDER BY p.status = 'pending' DESC, p.created_at DESC LIMIT 200"
    ))
    .fetch_all(db)
    .await?;
    let email = |r: &sqlx::postgres::PgRow| if named { json!(r.get::<Option<String>, _>("email")) } else { Value::Null };
    Ok(json!({
        "maxDiscountBps": MAX_DISCOUNT_BPS,
        "applications": applications.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id"), "account": r.get::<Uuid, _>("account_id"), "email": email(r), "name": r.get::<String, _>("name"),
            "contact": r.get::<String, _>("contact"), "business": r.get::<String, _>("business"), "volume": r.get::<String, _>("volume"),
            "status": r.get::<String, _>("status"), "note": r.get::<String, _>("note"), "created": r.get::<String, _>("created"),
        })).collect::<Vec<_>>(),
        "distributors": distributors.iter().map(|r| json!({
            "account": r.get::<Uuid, _>("account_id"), "email": email(r), "name": r.get::<String, _>("name"),
            "discountBps": r.get::<i32, _>("discount_bps"), "active": r.get::<bool, _>("active"), "stock": r.get::<i64, _>("stock"),
            "bought": r.get::<i64, _>("bought"), "sent": r.get::<i64, _>("sent"), "redeemed": r.get::<i64, _>("redeemed"),
            "inVouchers": r.get::<i64, _>("in_vouchers"), "created": r.get::<String, _>("created"),
        })).collect::<Vec<_>>(),
        "purchases": purchases.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id"), "account": r.get::<Uuid, _>("account_id"), "name": r.get::<String, _>("name"),
            "amount": r.get::<i64, _>("amount"), "price": r.get::<i64, _>("price"), "discountBps": r.get::<i32, _>("discount_bps"),
            "method": r.get::<String, _>("method"), "reference": r.get::<String, _>("reference"), "status": r.get::<String, _>("status"),
            "note": r.get::<String, _>("note"), "created": r.get::<String, _>("created"),
        })).collect::<Vec<_>>(),
    }))
}

/// What a decision changed, for the audit row.
pub struct Decided {
    pub account: Uuid,
    pub before: Value,
    pub after: Value,
}

/// Approves (making the member a distributor at `bps` off) or rejects a waiting application.
pub async fn review_application(tx: &mut Transaction<'_, Postgres>, id: Uuid, approve: bool, bps: i32, note: &str, by: Uuid) -> Result<Decided> {
    let note = text(note, "Note", 0, 500)?;
    let bps = discount(bps)?;
    let row = sqlx::query("SELECT account_id, name, status FROM core.distributor_application WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| not_found("application"))?;
    if row.get::<String, _>("status") != "pending" {
        return Err(Error(StatusCode::CONFLICT, "That application was already decided".into()));
    }
    let account: Uuid = row.get("account_id");
    let status = if approve { "approved" } else { "rejected" };
    sqlx::query("UPDATE core.distributor_application SET status = $2, note = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1")
        .bind(id)
        .bind(status)
        .bind(&note)
        .bind(by)
        .execute(&mut **tx)
        .await?;
    if approve {
        ensure_account(tx, account).await?;
        sqlx::query(
            "INSERT INTO core.distributor (account_id, name, discount_bps) VALUES ($1, $2, $3)
             ON CONFLICT (account_id) DO UPDATE SET discount_bps = $3, active = true, updated_at = now()",
        )
        .bind(account)
        .bind(row.get::<String, _>("name"))
        .bind(bps)
        .execute(&mut **tx)
        .await?;
    }
    Ok(Decided {
        account,
        before: json!({"status": "pending"}),
        after: json!({"status": status, "discount_bps": approve.then_some(bps)}),
    })
}

/// Approves a waiting purchase, adding its stock, or rejects it. A payment reference is approved only once.
pub async fn review_purchase(tx: &mut Transaction<'_, Postgres>, id: Uuid, approve: bool, note: &str, by: Uuid) -> Result<Decided> {
    let note = text(note, "Note", 0, 500)?;
    let row = sqlx::query("SELECT account_id, amount, price, status FROM core.stock_purchase WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| not_found("purchase"))?;
    if row.get::<String, _>("status") != "pending" {
        return Err(Error(StatusCode::CONFLICT, "That purchase was already decided".into()));
    }
    let account: Uuid = row.get("account_id");
    let amount: i64 = row.get("amount");
    let status = if approve { "approved" } else { "rejected" };
    sqlx::query("UPDATE core.stock_purchase SET status = $2, note = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1")
        .bind(id)
        .bind(status)
        .bind(&note)
        .bind(by)
        .execute(&mut **tx)
        .await
        .map_err(|error| {
            if duplicate(&error) {
                Error(
                    StatusCode::CONFLICT,
                    "A purchase with this payment method and reference was already approved".into(),
                )
            } else {
                error.into()
            }
        })?;
    if approve {
        tara_wallet::stock_add_in(tx, account, amount, &format!("stock:purchase:{id}"), "stock_purchase").await?;
    }
    Ok(Decided {
        account,
        before: json!({"status": "pending"}),
        after: json!({"status": status, "amount": amount, "price": row.get::<i64, _>("price")}),
    })
}

/// Changes a distributor's discount, or pauses and resumes them. A paused distributor keeps their stock and their
/// vouchers still work; they cannot buy, send or make vouchers.
pub async fn set(tx: &mut Transaction<'_, Postgres>, account: Uuid, bps: Option<i32>, active: Option<bool>) -> Result<Decided> {
    let row = sqlx::query("SELECT discount_bps, active FROM core.distributor WHERE account_id = $1 FOR UPDATE")
        .bind(account)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| not_found("distributor"))?;
    let before = (row.get::<i32, _>("discount_bps"), row.get::<bool, _>("active"));
    let bps = match bps {
        Some(bps) => discount(bps)?,
        None => before.0,
    };
    let active = active.unwrap_or(before.1);
    sqlx::query("UPDATE core.distributor SET discount_bps = $2, active = $3, updated_at = now() WHERE account_id = $1")
        .bind(account)
        .bind(bps)
        .bind(active)
        .execute(&mut **tx)
        .await?;
    Ok(Decided {
        account,
        before: json!({"discount_bps": before.0, "active": before.1}),
        after: json!({"discount_bps": bps, "active": active}),
    })
}
