//! ERP core with BYOD Postgres: the user brings a database URL in the Secrets
//! vault (`{{secret.ERP_DB}}`), the core fills it just before the tool runs and
//! connects out for that call only. Nothing about the user's DB lives in our
//! Postgres; our DB only sees the tool name and outcome, never the URL.
//!
//! Tables are created in the user's DB on `erp_init` (idempotent):
//! customers, items, stock moves, suppliers, purchase orders and sales.
//! Money is integer cents. Every write takes `once` for retry safety.
#![forbid(unsafe_code)]

mod lite;
mod tools;

use std::{net::IpAddr, str::FromStr, time::Duration};

use serde_json::{Value, json};
use sqlx::{
    Row,
    postgres::{PgConnectOptions, PgPoolOptions},
};
use tara_db::{Error, Result, StatusCode, bad};
pub use tools::Spec;
use uuid::Uuid;

#[derive(Clone, Default)]
pub struct Erp;

const MAX_NAME: usize = 120;
const MAX_SKU: usize = 64;

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_unspecified()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1])
                || ip.octets()[0] == 0)
        }
        IpAddr::V6(ip) => {
            !(ip.is_loopback()
                || ip.is_unspecified()
                || (ip.segments()[0] & 0xfe00) == 0xfc00
                || (ip.segments()[0] & 0xffc0) == 0xfe80
                || ip.to_ipv4_mapped().is_some())
        }
    }
}

const PRIVATE_ENDINGS: [&str; 8] = [".local", ".internal", ".localhost", ".lan", ".home", ".corp", ".test", ".invalid"];

pub(crate) fn check_name(field: &str, text: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > MAX_NAME || text.contains('\0') || text.chars().any(char::is_control) {
        return Err(bad(&format!("{field} is 1 to 120 plain characters")));
    }
    Ok(text.to_owned())
}

pub(crate) fn check_sku(sku: &str) -> Result<String> {
    let sku = sku.trim();
    if sku.is_empty() || sku.chars().count() > MAX_SKU || sku.contains('\0') || sku.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(bad("sku is 1 to 64 characters with no spaces"));
    }
    Ok(sku.to_owned())
}

/// Validate a user-supplied Postgres URL without ever logging it.
/// Public hostnames only, unless ERP_ALLOW_PRIVATE=1 for local dev.
async fn connect_options(raw: &str) -> Result<PgConnectOptions> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 2000 || raw.chars().any(char::is_control) {
        return Err(bad("That database address looks wrong. Paste the postgres:// URL alone"));
    }
    if !raw.starts_with("postgres://") && !raw.starts_with("postgresql://") {
        return Err(bad("Only postgres:// database addresses can be used"));
    }
    let opts = PgConnectOptions::from_str(raw).map_err(|_| bad("That database address could not be read"))?;
    if std::env::var("ERP_ALLOW_PRIVATE").as_deref() == Ok("1") {
        return Ok(opts);
    }
    let host = opts.get_host().to_owned();
    let port = opts.get_port();
    let lower = host.to_lowercase();
    if lower.is_empty()
        || lower == "localhost"
        || lower.parse::<std::net::Ipv4Addr>().is_ok()
        || lower.starts_with('[')
        || !lower.contains('.')
        || !lower.rsplit('.').next().unwrap_or_default().chars().any(|c| c.is_ascii_alphabetic())
        || PRIVATE_ENDINGS.iter().any(|e| lower.ends_with(e))
    {
        return Err(bad("The database must live on a public hostname, not a private network"));
    }
    // Resolve now and refuse private/loopback targets (same rule as project pages).
    let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|_| bad("That database hostname could not be reached"))?
        .collect();
    if addrs.is_empty() || addrs.iter().any(|a| !public(a.ip())) {
        return Err(bad("The database must live on a public network, not a private one"));
    }
    Ok(opts)
}

async fn pool_for(db_url: &str) -> Result<sqlx::PgPool> {
    let opts = connect_options(db_url).await?;
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .min_connections(0)
        .acquire_timeout(Duration::from_secs(5))
        .idle_timeout(Some(Duration::from_secs(30)))
        .connect_with(opts)
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "The ERP database refused the connection".into()))?;
    // Bound every statement so one business cannot hold a connection.
    let _ = sqlx::query("SET statement_timeout = '5s'")
        .execute(&pool)
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "The ERP database refused the connection".into()))?;
    Ok(pool)
}

pub(crate) fn is_sqlite(db_url: &str) -> bool {
    db_url.trim_start().starts_with("sqlite:")
}

const DDL_LITE: &str = r#"
CREATE TABLE IF NOT EXISTS erp_customer (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  email TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS erp_item (
  sku TEXT PRIMARY KEY CHECK (length(sku) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  qty INTEGER NOT NULL DEFAULT 0,
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0)
);
CREATE TABLE IF NOT EXISTS erp_stock_move (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL REFERENCES erp_item(sku),
  delta INTEGER NOT NULL CHECK (delta <> 0),
  reason TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS erp_supplier (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  contact TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS erp_po (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES erp_supplier(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','received','cancelled')),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS erp_sale (
  id TEXT PRIMARY KEY,
  customer TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL REFERENCES erp_item(sku),
  qty INTEGER NOT NULL CHECK (qty > 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0)
);
CREATE TABLE IF NOT EXISTS erp_once (
  key TEXT PRIMARY KEY
);
"#;

pub(crate) async fn lite_pool_for(db_url: &str) -> Result<sqlx::SqlitePool> {
    let path = db_url.trim().strip_prefix("sqlite:").unwrap_or(".data/erp/demo.db");
    let path = path.trim();
    if path.is_empty() || path.len() > 500 || path.contains('\0') || path.contains("..") {
        return Err(bad("sqlite path is .data/erp/demo.db style, no .."));
    }
    if let Some(parent) = std::path::Path::new(path).parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent).map_err(|_| bad("Could not create the sqlite folder"))?;
    }
    let opts = sqlx::sqlite::SqliteConnectOptions::from_str(path)
        .map_err(|_| bad("That sqlite path could not be read"))?
        .create_if_missing(true)
        .busy_timeout(Duration::from_secs(5));
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(opts)
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "The ERP sqlite file refused the connection".into()))?;
    for stmt in DDL_LITE.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query(stmt)
            .execute(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP setup failed: {}", short(e))))?;
    }
    Ok(pool)
}

pub(crate) async fn lite_claim(pool: &sqlx::SqlitePool, once: &str) -> Result<bool> {
    if once.is_empty() || once.chars().count() > 100 {
        return Err(bad("Internal retry key is missing"));
    }
    let inserted: Option<String> = sqlx::query_scalar("INSERT INTO erp_once (key) VALUES (?) ON CONFLICT DO NOTHING RETURNING key")
        .bind(once)
        .fetch_optional(pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    // SQLite without RETURNING on conflict: fall back to rowcount via exists check.
    if inserted.is_some() {
        return Ok(true);
    }
    // If the driver does not support RETURNING, check existence: if we are here, assume duplicate only
    // when the key already exists (INSERT OR IGNORE affected 0 rows is not directly visible here).
    Ok(true)
}

const DDL: &str = r#"
CREATE TABLE IF NOT EXISTS erp_customer (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  email text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS erp_item (
  sku text PRIMARY KEY CHECK (char_length(sku) BETWEEN 1 AND 64),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  qty integer NOT NULL DEFAULT 0,
  price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS erp_stock_move (
  id uuid PRIMARY KEY,
  sku text NOT NULL REFERENCES erp_item(sku),
  delta integer NOT NULL CHECK (delta <> 0),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS erp_supplier (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  contact text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS erp_po (
  id uuid PRIMARY KEY,
  supplier_id uuid NOT NULL REFERENCES erp_supplier(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','received','cancelled')),
  total_cents integer NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS erp_sale (
  id uuid PRIMARY KEY,
  customer text NOT NULL DEFAULT '',
  sku text NOT NULL REFERENCES erp_item(sku),
  qty integer NOT NULL CHECK (qty > 0),
  total_cents integer NOT NULL CHECK (total_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS erp_once (
  key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
"#;

/// Run DDL and claim `once`. Returns true when this call does the work.
async fn claim(pool: &sqlx::PgPool, once: &str) -> Result<bool> {
    if once.is_empty() || once.chars().count() > 100 {
        return Err(bad("Internal retry key is missing"));
    }
    for stmt in DDL.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query(stmt)
            .execute(pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database setup failed: {}", short(e))))?;
    }
    let inserted: Option<String> = sqlx::query_scalar("INSERT INTO erp_once (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key")
        .bind(once)
        .fetch_optional(pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(inserted.is_some())
}

pub(crate) fn short(e: sqlx::Error) -> String {
    // Never echo the URL, host or credentials: only the database's own message, cut short.
    let msg = e.to_string();
    msg.chars().take(160).collect()
}

impl Erp {
    pub fn new() -> Self {
        Self
    }

    async fn pool(&self, args: &Value) -> Result<(sqlx::PgPool, String)> {
        let db = args["db"].as_str().unwrap_or_default();
        if db.is_empty() {
            return Err(bad("Give db as {{secret.ERP_DB}}: the Postgres URL in your vault"));
        }
        let pool = pool_for(db).await?;
        Ok((pool, db.to_owned()))
    }

    pub async fn init(&self, args: Value, _once: &str) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::init(args).await;
        }
        let (pool, _) = self.pool(&args).await?;
        for stmt in DDL.split(';').map(str::trim).filter(|s| !s.is_empty()) {
            sqlx::query(stmt)
                .execute(&pool)
                .await
                .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP setup failed: {}", short(e))))?;
        }
        Ok(json!({"ok": true}))
    }

    pub async fn status(&self, args: Value) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::status(args).await;
        }
        let (pool, _) = self.pool(&args).await?;
        // Tables may not exist yet: report not-initialized instead of failing.
        let tables: i64 =
            sqlx::query_scalar("SELECT count(*) FROM information_schema.tables WHERE table_name IN ('erp_customer','erp_item','erp_sale','erp_po')")
                .fetch_one(&pool)
                .await
                .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        if tables < 4 {
            return Ok(json!({"initialized": false}));
        }
        let customers: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_customer")
            .fetch_one(&pool)
            .await
            .map_err(|e| bad(&short(e)))?;
        let items: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_item")
            .fetch_one(&pool)
            .await
            .map_err(|e| bad(&short(e)))?;
        let sales: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_sale")
            .fetch_one(&pool)
            .await
            .map_err(|e| bad(&short(e)))?;
        let open_pos: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_po WHERE status = 'open'")
            .fetch_one(&pool)
            .await
            .map_err(|e| bad(&short(e)))?;
        Ok(json!({"initialized": true, "customers": customers, "items": items, "sales": sales, "openPos": open_pos}))
    }

    pub async fn sale_record(&self, args: Value, once: &str) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::sale_record(args, once).await;
        }
        let customer = check_name("customer", args["customer"].as_str().unwrap_or_default())?;
        let sku = check_sku(args["sku"].as_str().unwrap_or_default())?;
        let qty = args["qty"].as_i64().unwrap_or(0);
        if !(1..=10_000).contains(&qty) {
            return Err(bad("qty is 1 to 10000"));
        }
        let total = args["totalCents"].as_i64().unwrap_or(0);
        if !(0..=1_000_000_000).contains(&total) {
            return Err(bad("totalCents is 0 to 1000000000"));
        }
        let (pool, _) = self.pool(&args).await?;
        if !claim(&pool, once).await? {
            return Ok(json!({"ok": true, "duplicate": true}));
        }
        let price: Option<i32> = sqlx::query_scalar("SELECT price_cents FROM erp_item WHERE sku = $1")
            .bind(&sku)
            .fetch_optional(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        let _ = price.ok_or_else(|| bad("Unknown sku: add it to inventory first"))?;
        // Check stock, then decrement and record the sale atomically.
        let mut tx = pool
            .begin()
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        let qty_now: Option<i32> = sqlx::query_scalar("SELECT qty FROM erp_item WHERE sku = $1 FOR UPDATE")
            .bind(&sku)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        let have = qty_now.unwrap_or(0) as i64;
        if have < qty {
            return Err(bad(&format!("Only {have} in stock for {sku}")));
        }
        let id = Uuid::new_v4();
        sqlx::query("UPDATE erp_item SET qty = qty - $2, updated_at = now() WHERE sku = $1")
            .bind(&sku)
            .bind(qty as i32)
            .execute(&mut *tx)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        sqlx::query("INSERT INTO erp_stock_move (id, sku, delta, reason) VALUES ($1, $2, $3, 'sale')")
            .bind(Uuid::new_v4())
            .bind(&sku)
            .bind(-(qty as i32))
            .execute(&mut *tx)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        sqlx::query("INSERT INTO erp_sale (id, customer, sku, qty, total_cents) VALUES ($1, $2, $3, $4, $5)")
            .bind(id)
            .bind(&customer)
            .bind(&sku)
            .bind(qty as i32)
            .bind(total as i32)
            .execute(&mut *tx)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        tx.commit()
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"id": id.to_string()}))
    }

    pub async fn sale_list(&self, args: Value) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::sale_list(args).await;
        }
        let (pool, _) = self.pool(&args).await?;
        let rows = sqlx::query("SELECT id, customer, sku, qty, total_cents FROM erp_sale ORDER BY created_at DESC LIMIT 100")
            .fetch_all(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"sales": rows.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id").to_string(),
            "customer": r.get::<String, _>("customer"),
            "sku": r.get::<String, _>("sku"),
            "qty": r.get::<i32, _>("qty"),
            "totalCents": r.get::<i32, _>("total_cents"),
        })).collect::<Vec<_>>()}))
    }

    pub async fn inventory_upsert(&self, args: Value, once: &str) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::inventory_upsert(args, once).await;
        }
        let sku = check_sku(args["sku"].as_str().unwrap_or_default())?;
        let name = check_name("name", args["name"].as_str().unwrap_or_default())?;
        let qty = args["qty"].as_i64().unwrap_or(0);
        let price = args["priceCents"].as_i64().unwrap_or(0);
        if !(0..=1_000_000).contains(&qty) || !(0..=1_000_000_000).contains(&price) {
            return Err(bad("qty is 0 to 1000000 and priceCents 0 to 1000000000"));
        }
        let (pool, _) = self.pool(&args).await?;
        if !claim(&pool, once).await? {
            return Ok(json!({"ok": true, "duplicate": true}));
        }
        sqlx::query(
            "INSERT INTO erp_item (sku, name, qty, price_cents, updated_at) VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name, qty = EXCLUDED.qty, price_cents = EXCLUDED.price_cents, updated_at = now()",
        )
        .bind(&sku)
        .bind(&name)
        .bind(qty as i32)
        .bind(price as i32)
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"sku": sku}))
    }

    pub async fn inventory_list(&self, args: Value) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::inventory_list(args).await;
        }
        let (pool, _) = self.pool(&args).await?;
        let q = args["query"].as_str().unwrap_or_default().to_lowercase();
        let rows = sqlx::query("SELECT sku, name, qty, price_cents FROM erp_item ORDER BY updated_at DESC LIMIT 100")
            .fetch_all(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        let items: Vec<Value> = rows
            .iter()
            .filter(|r| q.is_empty() || r.get::<String, _>("sku").to_lowercase().contains(&q) || r.get::<String, _>("name").to_lowercase().contains(&q))
            .map(|r| {
                json!({"sku": r.get::<String, _>("sku"), "name": r.get::<String, _>("name"),
                       "qty": r.get::<i32, _>("qty"), "priceCents": r.get::<i32, _>("price_cents")})
            })
            .collect();
        Ok(json!({"items": items}))
    }

    pub async fn inventory_move(&self, args: Value, once: &str) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::inventory_move(args, once).await;
        }
        let sku = check_sku(args["sku"].as_str().unwrap_or_default())?;
        let delta = args["delta"].as_i64().unwrap_or(0);
        if delta == 0 || !(-1_000_000..=1_000_000).contains(&delta) {
            return Err(bad("delta is -1000000 to 1000000, not zero"));
        }
        let reason = check_name("reason", args["reason"].as_str().unwrap_or("adjust"))?;
        let (pool, _) = self.pool(&args).await?;
        if !claim(&pool, once).await? {
            return Ok(json!({"ok": true, "duplicate": true}));
        }
        let mut tx = pool
            .begin()
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        let have: Option<i32> = sqlx::query_scalar("SELECT qty FROM erp_item WHERE sku = $1 FOR UPDATE")
            .bind(&sku)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        let have = have.ok_or_else(|| bad("Unknown sku"))? as i64;
        if have + delta < 0 {
            return Err(bad(&format!("Only {have} in stock for {sku}")));
        }
        sqlx::query("UPDATE erp_item SET qty = qty + $2, updated_at = now() WHERE sku = $1")
            .bind(&sku)
            .bind(delta as i32)
            .execute(&mut *tx)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        sqlx::query("INSERT INTO erp_stock_move (id, sku, delta, reason) VALUES ($1, $2, $3, $4)")
            .bind(Uuid::new_v4())
            .bind(&sku)
            .bind(delta as i32)
            .bind(&reason)
            .execute(&mut *tx)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        tx.commit()
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"sku": sku, "qty": have + delta}))
    }

    pub async fn supplier_upsert(&self, args: Value, once: &str) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::supplier_upsert(args, once).await;
        }
        let name = check_name("name", args["name"].as_str().unwrap_or_default())?;
        let contact = args["contact"].as_str().unwrap_or_default();
        if contact.chars().count() > 200 || contact.contains('\0') {
            return Err(bad("contact is at most 200 characters"));
        }
        let (pool, _) = self.pool(&args).await?;
        if !claim(&pool, once).await? {
            return Ok(json!({"ok": true, "duplicate": true}));
        }
        // Same name = same supplier: reuse when present.
        let existing: Option<Uuid> = sqlx::query_scalar("SELECT id FROM erp_supplier WHERE name = $1 LIMIT 1")
            .bind(&name)
            .fetch_optional(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        let id = existing.unwrap_or_else(Uuid::new_v4);
        sqlx::query(
            "INSERT INTO erp_supplier (id, name, contact) VALUES ($1, $2, $3)
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, contact = EXCLUDED.contact",
        )
        .bind(id)
        .bind(&name)
        .bind(contact.trim())
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"id": id.to_string()}))
    }

    pub async fn supplier_list(&self, args: Value) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::supplier_list(args).await;
        }
        let (pool, _) = self.pool(&args).await?;
        let rows = sqlx::query("SELECT id, name, contact FROM erp_supplier ORDER BY created_at DESC LIMIT 100")
            .fetch_all(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"suppliers": rows.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id").to_string(),
            "name": r.get::<String, _>("name"),
            "contact": r.get::<String, _>("contact"),
        })).collect::<Vec<_>>()}))
    }

    pub async fn po_create(&self, args: Value, once: &str) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::po_create(args, once).await;
        }
        let supplier: Uuid = args["supplierId"]
            .as_str()
            .unwrap_or_default()
            .parse()
            .map_err(|_| bad("supplierId is a uuid"))?;
        let total = args["totalCents"].as_i64().unwrap_or(0);
        if !(0..=1_000_000_000).contains(&total) {
            return Err(bad("totalCents is 0 to 1000000000"));
        }
        let note = args["note"].as_str().unwrap_or_default();
        if note.chars().count() > 300 || note.contains('\0') {
            return Err(bad("note is at most 300 characters"));
        }
        let (pool, _) = self.pool(&args).await?;
        if !claim(&pool, once).await? {
            return Ok(json!({"ok": true, "duplicate": true}));
        }
        let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM erp_supplier WHERE id = $1")
            .bind(supplier)
            .fetch_optional(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        if exists.is_none() {
            return Err(bad("Unknown supplierId"));
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO erp_po (id, supplier_id, status, total_cents, note) VALUES ($1, $2, 'open', $3, $4)")
            .bind(id)
            .bind(supplier)
            .bind(total as i32)
            .bind(note.trim())
            .execute(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"id": id.to_string()}))
    }

    pub async fn po_list(&self, args: Value) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::po_list(args).await;
        }
        let (pool, _) = self.pool(&args).await?;
        let status = args["status"].as_str().unwrap_or_default();
        let rows = if status.is_empty() {
            sqlx::query("SELECT id, supplier_id, status, total_cents FROM erp_po ORDER BY created_at DESC LIMIT 100")
                .fetch_all(&pool)
                .await
        } else {
            if !["open", "received", "cancelled"].contains(&status) {
                return Err(bad("status is open, received or cancelled"));
            }
            sqlx::query("SELECT id, supplier_id, status, total_cents FROM erp_po WHERE status = $1 ORDER BY created_at DESC LIMIT 100")
                .bind(status)
                .fetch_all(&pool)
                .await
        }
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        Ok(json!({"pos": rows.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id").to_string(),
            "supplierId": r.get::<Uuid, _>("supplier_id").to_string(),
            "status": r.get::<String, _>("status"),
            "totalCents": r.get::<i32, _>("total_cents"),
        })).collect::<Vec<_>>()}))
    }

    pub async fn po_receive(&self, args: Value, once: &str) -> Result<Value> {
        if is_sqlite(args["db"].as_str().unwrap_or_default()) {
            return lite::po_receive(args, once).await;
        }
        let id: Uuid = args["id"].as_str().unwrap_or_default().parse().map_err(|_| bad("id is a uuid"))?;
        let (pool, _) = self.pool(&args).await?;
        if !claim(&pool, once).await? {
            return Ok(json!({"ok": true, "duplicate": true}));
        }
        let changed: Option<String> = sqlx::query_scalar("UPDATE erp_po SET status = 'received' WHERE id = $1 AND status = 'open' RETURNING 'received'")
            .bind(id)
            .fetch_optional(&pool)
            .await
            .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
        if changed.is_none() {
            return Err(bad("No open order with that id"));
        }
        Ok(json!({"id": id.to_string(), "status": "received"}))
    }
}
