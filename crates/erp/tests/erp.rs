#![forbid(unsafe_code)]
use tara_erp::Erp;

#[tokio::test]
async fn sqlite_mini_erp_flows() {
    let db = "sqlite:.data/erp/test-erp.db";
    let _ = std::fs::remove_file(".data/erp/test-erp.db");
    let erp = Erp::new();
    let args = |v: serde_json::Value| v;
    erp.init(args(serde_json::json!({"db": db})), "t1").await.unwrap();
    let st = erp.status(args(serde_json::json!({"db": db}))).await.unwrap();
    assert_eq!(st["initialized"], true);
    erp.inventory_upsert(
        args(serde_json::json!({"db": db, "sku": "SKU-1", "name": "Widget", "qty": 10, "priceCents": 500})),
        "t2",
    )
    .await
    .unwrap();
    erp.inventory_move(
        args(serde_json::json!({"db": db, "sku": "SKU-1", "delta": 5, "reason": "restock"})),
        "t3",
    )
    .await
    .unwrap();
    let list = erp.inventory_list(args(serde_json::json!({"db": db, "query": "wid"}))).await.unwrap();
    assert_eq!(list["items"][0]["qty"], 15);
    erp.supplier_upsert(args(serde_json::json!({"db": db, "name": "Acme"})), "t4").await.unwrap();
    let sups = erp.supplier_list(args(serde_json::json!({"db": db}))).await.unwrap();
    let sid = sups["suppliers"][0]["id"].as_str().unwrap().to_owned();
    erp.po_create(
        args(serde_json::json!({"db": db, "supplierId": sid, "totalCents": 1000})),
        "t5",
    )
    .await
    .unwrap();
    let id = erp
        .sale_record(
            args(serde_json::json!({"db": db, "customer": "Aye", "sku": "SKU-1", "qty": 3, "totalCents": 1500})),
            "t6",
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(!id.is_empty());
    let sales = erp.sale_list(args(serde_json::json!({"db": db}))).await.unwrap();
    assert_eq!(sales["sales"].as_array().unwrap().len(), 1);
}
