//! SQLite backend for ERP: same tables, TEXT ids, `?` placeholders.
//! Used for local dev (`sqlite:.data/erp/demo.db`), Postgres BYOD for prod.
#![forbid(unsafe_code)]

use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{check_name, check_sku, lite_claim, lite_pool_for, short};

pub async fn init(args: Value) -> Result<Value> {
    let db = args["db"].as_str().unwrap_or_default();
    lite_pool_for(db).await?;
    Ok(json!({"ok": true}))
}

pub async fn status(args: Value) -> Result<Value> {
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    let customers: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_customer")
        .fetch_one(&pool)
        .await
        .map_err(|e| bad(&crate::short(e)))?;
    let items: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_item")
        .fetch_one(&pool)
        .await
        .map_err(|e| bad(&crate::short(e)))?;
    let sales: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_sale")
        .fetch_one(&pool)
        .await
        .map_err(|e| bad(&crate::short(e)))?;
    let open_pos: i64 = sqlx::query_scalar("SELECT count(*) FROM erp_po WHERE status = 'open'")
        .fetch_one(&pool)
        .await
        .map_err(|e| bad(&crate::short(e)))?;
    Ok(json!({"initialized": true, "customers": customers, "items": items, "sales": sales, "openPos": open_pos}))
}

pub async fn sale_record(args: Value, once: &str) -> Result<Value> {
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
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    lite_claim(&pool, once).await?;
    let price: Option<i64> = sqlx::query_scalar("SELECT price_cents FROM erp_item WHERE sku = ?")
        .bind(&sku)
        .fetch_optional(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    if price.is_none() {
        return Err(bad("Unknown sku: add it to inventory first"));
    }
    let have: Option<i64> = sqlx::query_scalar("SELECT qty FROM erp_item WHERE sku = ?")
        .bind(&sku)
        .fetch_optional(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    let have = have.unwrap_or(0);
    if have < qty {
        return Err(bad(&format!("Only {have} in stock for {sku}")));
    }
    let id = Uuid::new_v4().to_string();
    sqlx::query("UPDATE erp_item SET qty = qty - ? WHERE sku = ?")
        .bind(qty)
        .bind(&sku)
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    sqlx::query("INSERT INTO erp_stock_move (id, sku, delta, reason) VALUES (?, ?, ?, 'sale')")
        .bind(Uuid::new_v4().to_string())
        .bind(&sku)
        .bind(-qty)
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    sqlx::query("INSERT INTO erp_sale (id, customer, sku, qty, total_cents) VALUES (?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(&customer)
        .bind(&sku)
        .bind(qty)
        .bind(total)
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"id": id}))
}

pub async fn sale_list(args: Value) -> Result<Value> {
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    let rows = sqlx::query("SELECT id, customer, sku, qty, total_cents FROM erp_sale ORDER BY rowid DESC LIMIT 100")
        .fetch_all(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"sales": rows.iter().map(|r| json!({
        "id": r.get::<String, _>("id"),
        "customer": r.get::<String, _>("customer"),
        "sku": r.get::<String, _>("sku"),
        "qty": r.get::<i64, _>("qty"),
        "totalCents": r.get::<i64, _>("total_cents"),
    })).collect::<Vec<_>>()}))
}

pub async fn inventory_upsert(args: Value, once: &str) -> Result<Value> {
    let sku = check_sku(args["sku"].as_str().unwrap_or_default())?;
    let name = check_name("name", args["name"].as_str().unwrap_or_default())?;
    let qty = args["qty"].as_i64().unwrap_or(0);
    let price = args["priceCents"].as_i64().unwrap_or(0);
    if !(0..=1_000_000).contains(&qty) || !(0..=1_000_000_000).contains(&price) {
        return Err(bad("qty is 0 to 1000000 and priceCents 0 to 1000000000"));
    }
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    lite_claim(&pool, once).await?;
    sqlx::query(
        "INSERT INTO erp_item (sku, name, qty, price_cents) VALUES (?, ?, ?, ?)
         ON CONFLICT (sku) DO UPDATE SET name = excluded.name, qty = excluded.qty, price_cents = excluded.price_cents",
    )
    .bind(&sku)
    .bind(&name)
    .bind(qty)
    .bind(price)
    .execute(&pool)
    .await
    .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"sku": sku}))
}

pub async fn inventory_list(args: Value) -> Result<Value> {
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    let q = args["query"].as_str().unwrap_or_default().to_lowercase();
    let rows = sqlx::query("SELECT sku, name, qty, price_cents FROM erp_item LIMIT 100")
        .fetch_all(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    let items: Vec<Value> = rows
        .iter()
        .filter(|r| q.is_empty() || r.get::<String, _>("sku").to_lowercase().contains(&q) || r.get::<String, _>("name").to_lowercase().contains(&q))
        .map(|r| {
            json!({"sku": r.get::<String, _>("sku"), "name": r.get::<String, _>("name"),
                        "qty": r.get::<i64, _>("qty"), "priceCents": r.get::<i64, _>("price_cents")})
        })
        .collect();
    Ok(json!({"items": items}))
}

pub async fn inventory_move(args: Value, once: &str) -> Result<Value> {
    let sku = check_sku(args["sku"].as_str().unwrap_or_default())?;
    let delta = args["delta"].as_i64().unwrap_or(0);
    if delta == 0 || !(-1_000_000..=1_000_000).contains(&delta) {
        return Err(bad("delta is -1000000 to 1000000, not zero"));
    }
    let reason = check_name("reason", args["reason"].as_str().unwrap_or("adjust"))?;
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    lite_claim(&pool, once).await?;
    let have: Option<i64> = sqlx::query_scalar("SELECT qty FROM erp_item WHERE sku = ?")
        .bind(&sku)
        .fetch_optional(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    let have = have.ok_or_else(|| bad("Unknown sku"))?;
    if have + delta < 0 {
        return Err(bad(&format!("Only {have} in stock for {sku}")));
    }
    sqlx::query("UPDATE erp_item SET qty = qty + ? WHERE sku = ?")
        .bind(delta)
        .bind(&sku)
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    sqlx::query("INSERT INTO erp_stock_move (id, sku, delta, reason) VALUES (?, ?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(&sku)
        .bind(delta)
        .bind(&reason)
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"sku": sku, "qty": have + delta}))
}

pub async fn supplier_upsert(args: Value, once: &str) -> Result<Value> {
    let name = check_name("name", args["name"].as_str().unwrap_or_default())?;
    let contact = args["contact"].as_str().unwrap_or_default();
    if contact.chars().count() > 200 || contact.contains('\0') {
        return Err(bad("contact is at most 200 characters"));
    }
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    lite_claim(&pool, once).await?;
    let existing: Option<String> = sqlx::query_scalar("SELECT id FROM erp_supplier WHERE name = ? LIMIT 1")
        .bind(&name)
        .fetch_optional(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    let id = existing.unwrap_or_else(|| Uuid::new_v4().to_string());
    sqlx::query(
        "INSERT INTO erp_supplier (id, name, contact) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, contact = excluded.contact",
    )
    .bind(&id)
    .bind(&name)
    .bind(contact.trim())
    .execute(&pool)
    .await
    .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"id": id}))
}

pub async fn supplier_list(args: Value) -> Result<Value> {
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    let rows = sqlx::query("SELECT id, name, contact FROM erp_supplier LIMIT 100")
        .fetch_all(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"suppliers": rows.iter().map(|r| json!({
        "id": r.get::<String, _>("id"),
        "name": r.get::<String, _>("name"),
        "contact": r.get::<String, _>("contact"),
    })).collect::<Vec<_>>()}))
}

pub async fn po_create(args: Value, once: &str) -> Result<Value> {
    let supplier = args["supplierId"].as_str().unwrap_or_default().to_owned();
    if supplier.parse::<Uuid>().is_err() && supplier.len() < 8 {
        return Err(bad("supplierId is a uuid"));
    }
    let total = args["totalCents"].as_i64().unwrap_or(0);
    if !(0..=1_000_000_000).contains(&total) {
        return Err(bad("totalCents is 0 to 1000000000"));
    }
    let note = args["note"].as_str().unwrap_or_default();
    if note.chars().count() > 300 || note.contains('\0') {
        return Err(bad("note is at most 300 characters"));
    }
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    lite_claim(&pool, once).await?;
    let exists: Option<String> = sqlx::query_scalar("SELECT id FROM erp_supplier WHERE id = ?")
        .bind(&supplier)
        .fetch_optional(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    if exists.is_none() {
        return Err(bad("Unknown supplierId"));
    }
    let id = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO erp_po (id, supplier_id, status, total_cents, note) VALUES (?, ?, 'open', ?, ?)")
        .bind(&id)
        .bind(&supplier)
        .bind(total)
        .bind(note.trim())
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"id": id}))
}

pub async fn po_list(args: Value) -> Result<Value> {
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    let status = args["status"].as_str().unwrap_or_default();
    if !status.is_empty() && !["open", "received", "cancelled"].contains(&status) {
        return Err(bad("status is open, received or cancelled"));
    }
    let rows = if status.is_empty() {
        sqlx::query("SELECT id, supplier_id, status, total_cents FROM erp_po LIMIT 100")
            .fetch_all(&pool)
            .await
    } else {
        sqlx::query("SELECT id, supplier_id, status, total_cents FROM erp_po WHERE status = ? LIMIT 100")
            .bind(status)
            .fetch_all(&pool)
            .await
    }
    .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    Ok(json!({"pos": rows.iter().map(|r| json!({
        "id": r.get::<String, _>("id"),
        "supplierId": r.get::<String, _>("supplier_id"),
        "status": r.get::<String, _>("status"),
        "totalCents": r.get::<i64, _>("total_cents"),
    })).collect::<Vec<_>>()}))
}

pub async fn po_receive(args: Value, once: &str) -> Result<Value> {
    let id = args["id"].as_str().unwrap_or_default().to_owned();
    if id.is_empty() {
        return Err(bad("id is required"));
    }
    let db = args["db"].as_str().unwrap_or_default();
    let pool = lite_pool_for(db).await?;
    lite_claim(&pool, once).await?;
    let res = sqlx::query("UPDATE erp_po SET status = 'received' WHERE id = ? AND status = 'open'")
        .bind(&id)
        .execute(&pool)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("ERP database refused: {}", short(e))))?;
    if res.rows_affected() == 0 {
        return Err(bad("No open order with that id"));
    }
    Ok(json!({"id": id, "status": "received"}))
}
