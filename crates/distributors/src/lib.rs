//! Distributors: members who resell credit. A member applies; staff approve in HQ and set a discount (at most
//! `MAX_DISCOUNT_BPS`). A distributor buys stock at that discount, pays off-site, and staff approve the purchase
//! once the payment arrives; one payment reference is approved once. Stock is kept apart from their own balance
//! and becomes ordinary paid credit only when it reaches someone: sent to a member by handle, a voucher redeemed,
//! or moved to their own balance. Every movement goes through `tara_wallet`, once per key.
//!
//! This crate owns `core.distributor*`, `core.stock_purchase` and `core.voucher`. Someone else's purchase or
//! voucher is a 404.
#![forbid(unsafe_code)]

pub mod staff;
mod tools;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use tools::Spec;

/// The largest discount, in basis points (8%). The database holds the same cap.
pub const MAX_DISCOUNT_BPS: i32 = 800;
/// One purchase of stock: $1 to $100,000.
pub const MIN_PURCHASE: i64 = 1_000;
pub const MAX_PURCHASE: i64 = 100_000_000;
/// Purchases waiting for staff at once.
const MAX_PENDING: i64 = 5;
/// Code characters: Crockford's base32, so 0/O and 1/I/L read the same.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_CHARS: usize = 20;

#[derive(Clone)]
pub struct Distributors {
    db: PgPool,
}

/// What staff pay for `amount` of stock at `bps` off: rounded up, so a discount never costs Tara a unit.
pub fn price(amount: i64, bps: i32) -> i64 {
    let bps = i64::from(bps.clamp(0, MAX_DISCOUNT_BPS));
    (amount * (10_000 - bps) + 9_999) / 10_000
}

fn not_found(what: &str) -> Error {
    Error(StatusCode::NOT_FOUND, format!("There is no such {what}"))
}

fn text(value: &str, name: &str, min: usize, max: usize) -> Result<String> {
    let value = value.trim();
    let count = value.chars().count();
    if count < min || count > max {
        return Err(bad(&format!("{name} must be {min} to {max} characters")));
    }
    if value.chars().any(|c| c.is_control() && c != '\n') {
        return Err(bad(&format!("{name} has characters that cannot be shown")));
    }
    Ok(value.to_string())
}

/// A new voucher code and the body its hash is made from.
fn new_code() -> (String, String) {
    let mut bytes = Vec::with_capacity(26);
    for _ in 0..2 {
        let id = Uuid::new_v4();
        let raw = id.as_bytes();
        // Bytes 6 and 8 carry the version and variant; the rest are random.
        bytes.extend(raw.iter().enumerate().filter(|(i, _)| *i != 6 && *i != 8).map(|(_, b)| *b));
    }
    let body: String = bytes.iter().take(CODE_CHARS).map(|b| ALPHABET[usize::from(b & 31)] as char).collect();
    let shown = format!("TARA-{}-{}-{}-{}", &body[0..5], &body[5..10], &body[10..15], &body[15..20]);
    (shown, body)
}

/// The code as typed, in the form its hash is made from, or `None` if it cannot be one.
fn code_body(typed: &str) -> Option<String> {
    let mut body: String = typed
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        })
        .collect();
    if body.len() == CODE_CHARS + 4 && body.starts_with("TARA") {
        body.drain(..4);
    }
    (body.len() == CODE_CHARS && body.bytes().all(|b| ALPHABET.contains(&b))).then_some(body)
}

fn hash(body: &str) -> Vec<u8> {
    Sha256::digest(body.as_bytes()).to_vec()
}

const AT: &str = "'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'";

impl Distributors {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    /// The caller as a distributor, if one is active. A suspended one may look but not move stock.
    async fn active(&self, account: Uuid) -> Result<i32> {
        let row = sqlx::query("SELECT discount_bps, active FROM core.distributor WHERE account_id = $1")
            .bind(account)
            .fetch_optional(&self.db)
            .await?;
        match row {
            Some(row) if row.get::<bool, _>("active") => Ok(row.get("discount_bps")),
            Some(_) => Err(Error(StatusCode::FORBIDDEN, "Your distributor account is paused; contact Tara".into())),
            None => Err(Error(StatusCode::FORBIDDEN, "Only distributors can do this; apply first".into())),
        }
    }

    pub async fn status(&self, account: Uuid) -> Result<Value> {
        let distributor = sqlx::query(
            "SELECT d.name, d.discount_bps, d.active, coalesce(w.stock, 0) AS stock,
                    (SELECT count(*) FROM core.stock_purchase p WHERE p.account_id = d.account_id AND p.status = 'pending') AS pending,
                    (SELECT coalesce(sum(amount), 0)::bigint FROM core.voucher v WHERE v.account_id = d.account_id AND v.status = 'active') AS in_vouchers
             FROM core.distributor d LEFT JOIN core.wallet w ON w.account_id = d.account_id WHERE d.account_id = $1",
        )
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .map(|r| {
            json!({
                "name": r.get::<String, _>("name"), "discountBps": r.get::<i32, _>("discount_bps"), "active": r.get::<bool, _>("active"),
                "stock": r.get::<i64, _>("stock"), "pendingPurchases": r.get::<i64, _>("pending"), "inActiveVouchers": r.get::<i64, _>("in_vouchers"),
            })
        });
        let application = sqlx::query(&format!(
            "SELECT id, status, note, to_char(created_at AT TIME ZONE 'UTC', {AT}) AS created
             FROM core.distributor_application WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1"
        ))
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .map(|r| {
            json!({"id": r.get::<Uuid, _>("id"), "status": r.get::<String, _>("status"), "note": r.get::<String, _>("note"), "created": r.get::<String, _>("created")})
        });
        Ok(json!({"distributor": distributor, "application": application, "maxDiscountBps": MAX_DISCOUNT_BPS, "units": "1000 units = $1"}))
    }

    pub async fn apply(&self, account: Uuid, name: &str, contact: &str, business: &str, volume: &str) -> Result<Value> {
        let name = text(name, "Name", 1, 100)?;
        let contact = text(contact, "Contact", 1, 200)?;
        let business = text(business, "Business", 1, 1000)?;
        let volume = text(volume, "Volume", 0, 200)?;
        let is: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.distributor WHERE account_id = $1)")
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if is {
            return Err(Error(StatusCode::CONFLICT, "You are already a distributor".into()));
        }
        sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(account)
            .execute(&self.db)
            .await?;
        let id = Uuid::new_v4();
        let saved = sqlx::query(
            "INSERT INTO core.distributor_application (id, account_id, name, contact, business, volume)
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING",
        )
        .bind(id)
        .bind(account)
        .bind(&name)
        .bind(&contact)
        .bind(&business)
        .bind(&volume)
        .execute(&self.db)
        .await?
        .rows_affected();
        if saved == 0 {
            return Err(Error(StatusCode::CONFLICT, "Your application is already waiting for Tara's team".into()));
        }
        Ok(json!({"applicationId": id, "status": "pending"}))
    }

    pub async fn withdraw(&self, account: Uuid) -> Result<Value> {
        let done = sqlx::query("UPDATE core.distributor_application SET status = 'withdrawn' WHERE account_id = $1 AND status = 'pending'")
            .bind(account)
            .execute(&self.db)
            .await?
            .rows_affected();
        if done == 0 {
            return Err(not_found("waiting application"));
        }
        Ok(json!({"status": "withdrawn"}))
    }

    pub async fn quote(&self, account: Uuid, amount: i64) -> Result<Value> {
        let bps = self.active(account).await?;
        purchase_amount(amount)?;
        Ok(json!({"amount": amount, "price": price(amount, bps), "discountBps": bps}))
    }

    /// Asks for stock. Nothing moves until staff see the payment and approve it.
    pub async fn buy(&self, account: Uuid, amount: i64, method: &str, reference: &str, once: &str) -> Result<Value> {
        let bps = self.active(account).await?;
        purchase_amount(amount)?;
        let method = text(method, "Payment method", 1, 50)?;
        let reference = text(reference, "Payment reference", 1, 200)?;
        let mut tx = self.db.begin().await?;
        // One distributor's purchases queue, so the pending limit holds.
        sqlx::query("SELECT 1 FROM core.distributor WHERE account_id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        if let Some(id) = sqlx::query_scalar::<_, Uuid>("SELECT id FROM core.stock_purchase WHERE account_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?
        {
            return Ok(json!({"purchaseId": id, "status": "pending"}));
        }
        let pending: i64 = sqlx::query_scalar("SELECT count(*) FROM core.stock_purchase WHERE account_id = $1 AND status = 'pending'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if pending >= MAX_PENDING {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                format!("You have {MAX_PENDING} purchases waiting; wait for them first"),
            ));
        }
        let id = Uuid::new_v4();
        let cost = price(amount, bps);
        sqlx::query(
            "INSERT INTO core.stock_purchase (id, account_id, amount, price, discount_bps, method, reference, once)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(id)
        .bind(account)
        .bind(amount)
        .bind(cost)
        .bind(bps)
        .bind(&method)
        .bind(&reference)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(json!({"purchaseId": id, "status": "pending", "amount": amount, "price": cost, "discountBps": bps}))
    }

    pub async fn cancel_purchase(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let done = sqlx::query("UPDATE core.stock_purchase SET status = 'cancelled' WHERE id = $1 AND account_id = $2 AND status = 'pending'")
            .bind(id)
            .bind(account)
            .execute(&self.db)
            .await?
            .rows_affected();
        if done == 0 {
            return Err(not_found("waiting purchase"));
        }
        Ok(json!({"purchaseId": id, "status": "cancelled"}))
    }

    /// Gives `amount` of stock to a member with a listed profile, as paid credit.
    pub async fn send(&self, account: Uuid, handle: &str, amount: i64, note: &str, once: &str) -> Result<Value> {
        self.active(account).await?;
        let note = text(note, "Note", 0, 100)?;
        let to: Uuid = sqlx::query_scalar("SELECT account_id FROM core.profile WHERE handle = lower($1) AND listed")
            .bind(handle.trim().trim_start_matches('@'))
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(|| not_found("member; they need a listed profile with that handle"))?;
        self.give(account, to, amount, &note, once).await
    }

    /// Moves stock to the distributor's own balance, to spend themselves.
    pub async fn use_stock(&self, account: Uuid, amount: i64, once: &str) -> Result<Value> {
        self.active(account).await?;
        self.give(account, account, amount, "Own use", once).await
    }

    async fn give(&self, account: Uuid, to: Uuid, amount: i64, note: &str, once: &str) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        if !tara_wallet::stock_take_in(&mut tx, account, amount, &format!("stock:send:{once}"), "stock_send").await? {
            let row = sqlx::query("SELECT id, amount FROM core.distributor_transfer WHERE account_id = $1 AND once = $2")
                .bind(account)
                .bind(once)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| Error(StatusCode::CONFLICT, "That request was already used".into()))?;
            return Ok(json!({"transferId": row.get::<Uuid, _>("id"), "amount": row.get::<i64, _>("amount"), "sent": false}));
        }
        let id = Uuid::new_v4();
        tara_wallet::grant_in(&mut tx, to, amount, &format!("distributor:{id}"), "distributor_credit").await?;
        sqlx::query("INSERT INTO core.distributor_transfer (id, account_id, to_account, amount, note, once) VALUES ($1, $2, $3, $4, $5, $6)")
            .bind(id)
            .bind(account)
            .bind(to)
            .bind(amount)
            .bind(note)
            .bind(once)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(json!({"transferId": id, "amount": amount, "sent": true}))
    }

    /// Sets `amount` of stock aside in a one-time code. The code is in this answer only; Tara keeps its hash.
    pub async fn make_voucher(&self, account: Uuid, amount: i64, note: &str, once: &str) -> Result<Value> {
        self.active(account).await?;
        let note = text(note, "Note", 0, 100)?;
        let mut tx = self.db.begin().await?;
        if !tara_wallet::stock_take_in(&mut tx, account, amount, &format!("stock:voucher:{once}"), "stock_voucher").await? {
            let row = sqlx::query("SELECT id, prefix, amount FROM core.voucher WHERE account_id = $1 AND once = $2")
                .bind(account)
                .bind(once)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| Error(StatusCode::CONFLICT, "That request was already used".into()))?;
            return Ok(json!({
                "voucherId": row.get::<Uuid, _>("id"), "prefix": row.get::<String, _>("prefix"), "amount": row.get::<i64, _>("amount"),
                "code": null, "message": "This voucher was made before and its code was shown then. Cancel it and make another if the code is lost.",
            }));
        }
        let (code, body) = new_code();
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO core.voucher (id, account_id, code_hash, prefix, amount, note, once) VALUES ($1, $2, $3, $4, $5, $6, $7)")
            .bind(id)
            .bind(account)
            .bind(hash(&body))
            .bind(&code[..10])
            .bind(amount)
            .bind(&note)
            .bind(once)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(json!({"voucherId": id, "code": code, "amount": amount, "message": "Give this code to your customer. It is shown only now."}))
    }

    /// An unused voucher's amount goes back to stock.
    pub async fn cancel_voucher(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        let amount: i64 = sqlx::query_scalar(
            "UPDATE core.voucher SET status = 'cancelled', cancelled_at = now()
             WHERE id = $1 AND account_id = $2 AND status = 'active' RETURNING amount",
        )
        .bind(id)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| not_found("unused voucher"))?;
        tara_wallet::stock_add_in(&mut tx, account, amount, &format!("stock:voucher-cancel:{id}"), "stock_voucher_cancel").await?;
        tx.commit().await?;
        Ok(json!({"voucherId": id, "status": "cancelled", "returned": amount}))
    }

    /// Any member: a voucher's amount becomes their paid credit. A wrong, used or cancelled code is a 404 alike.
    pub async fn redeem(&self, account: Uuid, code: &str) -> Result<Value> {
        let invalid = || Error(StatusCode::NOT_FOUND, "That code is not a voucher that can be used".into());
        let body = code_body(code).ok_or_else(invalid)?;
        let mut tx = self.db.begin().await?;
        let row = sqlx::query("SELECT id, amount, status, redeemed_by FROM core.voucher WHERE code_hash = $1 FOR UPDATE")
            .bind(hash(&body))
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(invalid)?;
        let id: Uuid = row.get("id");
        let amount: i64 = row.get("amount");
        match row.get::<String, _>("status").as_str() {
            "active" => {}
            // The same person asking again gets the same answer.
            "redeemed" if row.get::<Option<Uuid>, _>("redeemed_by") == Some(account) => {
                return Ok(json!({"voucherId": id, "added": amount, "redeemed": false}));
            }
            _ => return Err(invalid()),
        }
        sqlx::query("UPDATE core.voucher SET status = 'redeemed', redeemed_by = $2, redeemed_at = now() WHERE id = $1")
            .bind(id)
            .bind(account)
            .execute(&mut *tx)
            .await?;
        tara_wallet::grant_in(&mut tx, account, amount, &format!("voucher:{id}"), "voucher_redeem").await?;
        tx.commit().await?;
        Ok(json!({"voucherId": id, "added": amount, "redeemed": true}))
    }

    /// The distributor's purchases, vouchers, sends and customers. A customer shows by handle only when their
    /// profile is listed.
    pub async fn history(&self, account: Uuid) -> Result<Value> {
        let purchases = sqlx::query(&format!(
            "SELECT id, amount, price, discount_bps, method, reference, status, note, to_char(created_at AT TIME ZONE 'UTC', {AT}) AS created
             FROM core.stock_purchase WHERE account_id = $1 ORDER BY created_at DESC LIMIT 50"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let vouchers = sqlx::query(&format!(
            "SELECT v.id, v.prefix, v.amount, v.status, v.note, p.handle, to_char(v.created_at AT TIME ZONE 'UTC', {AT}) AS created
             FROM core.voucher v LEFT JOIN core.profile p ON p.account_id = v.redeemed_by AND p.listed
             WHERE v.account_id = $1 ORDER BY v.created_at DESC LIMIT 100"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let sends = sqlx::query(&format!(
            "SELECT t.id, t.amount, t.note, t.to_account = t.account_id AS own, p.handle, to_char(t.created_at AT TIME ZONE 'UTC', {AT}) AS created
             FROM core.distributor_transfer t LEFT JOIN core.profile p ON p.account_id = t.to_account AND p.listed
             WHERE t.account_id = $1 ORDER BY t.created_at DESC LIMIT 100"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let customers = sqlx::query(
            "WITH got AS (
                 SELECT to_account AS who, amount FROM core.distributor_transfer WHERE account_id = $1 AND to_account <> account_id
                 UNION ALL
                 SELECT redeemed_by, amount FROM core.voucher WHERE account_id = $1 AND status = 'redeemed' AND redeemed_by <> account_id
             )
             SELECT p.handle, count(*) AS times, sum(g.amount)::bigint AS total
             FROM got g LEFT JOIN core.profile p ON p.account_id = g.who AND p.listed
             GROUP BY g.who, p.handle ORDER BY total DESC LIMIT 100",
        )
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let who = |handle: Option<String>| handle.map_or_else(|| "Member".to_string(), |h| format!("@{h}"));
        Ok(json!({
            "purchases": purchases.iter().map(|r| json!({
                "id": r.get::<Uuid, _>("id"), "amount": r.get::<i64, _>("amount"), "price": r.get::<i64, _>("price"),
                "discountBps": r.get::<i32, _>("discount_bps"), "method": r.get::<String, _>("method"), "reference": r.get::<String, _>("reference"),
                "status": r.get::<String, _>("status"), "note": r.get::<String, _>("note"), "created": r.get::<String, _>("created"),
            })).collect::<Vec<_>>(),
            "vouchers": vouchers.iter().map(|r| json!({
                "id": r.get::<Uuid, _>("id"), "prefix": r.get::<String, _>("prefix"), "amount": r.get::<i64, _>("amount"),
                "status": r.get::<String, _>("status"), "note": r.get::<String, _>("note"),
                "redeemedBy": (r.get::<String, _>("status") == "redeemed").then(|| who(r.get("handle"))), "created": r.get::<String, _>("created"),
            })).collect::<Vec<_>>(),
            "sends": sends.iter().map(|r| json!({
                "id": r.get::<Uuid, _>("id"), "amount": r.get::<i64, _>("amount"), "note": r.get::<String, _>("note"),
                "to": if r.get::<bool, _>("own") { "You".to_string() } else { who(r.get("handle")) }, "created": r.get::<String, _>("created"),
            })).collect::<Vec<_>>(),
            "customers": customers.iter().map(|r| json!({
                "who": who(r.get("handle")), "times": r.get::<i64, _>("times"), "total": r.get::<i64, _>("total"),
            })).collect::<Vec<_>>(),
        }))
    }
}

fn purchase_amount(amount: i64) -> Result<()> {
    if !(MIN_PURCHASE..=MAX_PURCHASE).contains(&amount) {
        return Err(bad("One purchase is $1 to $100,000 of stock (1,000 to 100,000,000 units)"));
    }
    Ok(())
}

/// A unique index refused the change.
pub(crate) fn duplicate(error: &sqlx::Error) -> bool {
    error.as_database_error().and_then(|e| e.code()).as_deref() == Some("23505")
}

/// Locks nothing itself: used by `staff` inside its transaction.
pub(crate) async fn ensure_account(tx: &mut Transaction<'_, Postgres>, account: Uuid) -> Result<()> {
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(account)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn price_rounds_up_and_caps_the_discount() {
        assert_eq!(price(10_000, 0), 10_000);
        assert_eq!(price(10_000, 800), 9_200);
        assert_eq!(price(10_000, 5_000), 9_200);
        assert_eq!(price(1_001, 800), 921);
    }

    #[test]
    fn codes_read_back_however_typed() {
        let (code, body) = new_code();
        assert_eq!(code.len(), 28);
        assert_eq!(code_body(&code).as_deref(), Some(body.as_str()));
        assert_eq!(code_body(&code.to_lowercase().replace('-', " ")).as_deref(), Some(body.as_str()));
        assert_eq!(code_body(&body).as_deref(), Some(body.as_str()));
        assert_eq!(code_body("TARA-short"), None);
        assert_ne!(new_code().1, body);
    }
}
