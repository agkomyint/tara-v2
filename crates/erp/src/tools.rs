//! ERP app actions: what Tara does as tools and programs do at `/v1/apps/erp`.
#![forbid(unsafe_code)]

use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use crate::Erp;

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(
    name: &'static str,
    action: &'static str,
    description: &'static str,
    properties: Value,
    required: &[&str],
    ask_first: bool,
) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

fn db_prop() -> Value {
    json!({"type": "string", "maxLength": 2000, "description": "Connection string from {{secret.ERP_DB}}: postgres:// on a public host, or sqlite:.data/erp/demo.db for local dev."})
}

impl Erp {
    pub fn specs(&self) -> Vec<Spec> {
        let db = db_prop();
        let sku = json!({"type": "string", "maxLength": 64});
        let name = json!({"type": "string", "maxLength": 120});
        vec![
            spec(
                "erp_init",
                "init",
                "Create ERP tables in the given database (idempotent). Give db as {{secret.ERP_DB}}.",
                json!({"db": db.clone()}),
                &["db"],
                true,
            ),
            spec(
                "erp_status",
                "status",
                "Counts of customers, items, sales and open purchase orders.",
                json!({"db": db.clone()}),
                &["db"],
                false,
            ),
            spec(
                "sale_record",
                "sale_record",
                "Record a sale: decrements stock atomically. qty 1-10000.",
                json!({"db": db.clone(), "customer": name.clone(), "sku": sku.clone(), "qty": {"type": "integer"}, "totalCents": {"type": "integer"}}),
                &["db", "customer", "sku", "qty", "totalCents"],
                true,
            ),
            spec(
                "sale_list",
                "sale_list",
                "Newest 100 sales.",
                json!({"db": db.clone()}),
                &["db"],
                false,
            ),
            spec(
                "inventory_upsert",
                "inventory_upsert",
                "Add or replace an item: sku, name, qty, priceCents.",
                json!({"db": db.clone(), "sku": sku.clone(), "name": name.clone(), "qty": {"type": "integer"}, "priceCents": {"type": "integer"}}),
                &["db", "sku", "name", "qty", "priceCents"],
                true,
            ),
            spec(
                "inventory_list",
                "inventory_list",
                "Newest 100 items, optionally filtered by query in sku or name.",
                json!({"db": db.clone(), "query": {"type": "string", "maxLength": 200}}),
                &["db"],
                false,
            ),
            spec(
                "inventory_move",
                "inventory_move",
                "Adjust stock: delta nonzero, reason required. Refuses to go negative.",
                json!({"db": db.clone(), "sku": sku.clone(), "delta": {"type": "integer"}, "reason": {"type": "string", "maxLength": 120}}),
                &["db", "sku", "delta", "reason"],
                true,
            ),
            spec(
                "supplier_upsert",
                "supplier_upsert",
                "Add a supplier by name (reuses same name), optional contact.",
                json!({"db": db.clone(), "name": name.clone(), "contact": {"type": "string", "maxLength": 200}}),
                &["db", "name"],
                true,
            ),
            spec(
                "supplier_list",
                "supplier_list",
                "Newest 100 suppliers.",
                json!({"db": db.clone()}),
                &["db"],
                false,
            ),
            spec(
                "po_create",
                "po_create",
                "Open a purchase order for a supplier.",
                json!({"db": db.clone(), "supplierId": {"type": "string", "format": "uuid"}, "totalCents": {"type": "integer"}, "note": {"type": "string", "maxLength": 300}}),
                &["db", "supplierId", "totalCents"],
                true,
            ),
            spec(
                "po_list",
                "po_list",
                "Newest 100 purchase orders, optionally filtered by status open/received/cancelled.",
                json!({"db": db.clone(), "status": {"type": "string"}}),
                &["db"],
                false,
            ),
            spec(
                "po_receive",
                "po_receive",
                "Mark an open purchase order received.",
                json!({"db": db.clone(), "id": {"type": "string", "format": "uuid"}}),
                &["db", "id"],
                true,
            ),
        ]
    }

    pub async fn run(&self, _account: Uuid, name: &str, args: Value, once: &str) -> Result<Value> {
        if !args.is_object() {
            return Err(Error(StatusCode::BAD_REQUEST, "Arguments must be a JSON object".into()));
        }
        Ok(match name {
            "erp_init" => self.init(args, once).await?,
            "erp_status" => self.status(args).await?,
            "sale_record" => self.sale_record(args, once).await?,
            "sale_list" => self.sale_list(args).await?,
            "inventory_upsert" => self.inventory_upsert(args, once).await?,
            "inventory_list" => self.inventory_list(args).await?,
            "inventory_move" => self.inventory_move(args, once).await?,
            "supplier_upsert" => self.supplier_upsert(args, once).await?,
            "supplier_list" => self.supplier_list(args).await?,
            "po_create" => self.po_create(args, once).await?,
            "po_list" => self.po_list(args).await?,
            "po_receive" => self.po_receive(args, once).await?,
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}
