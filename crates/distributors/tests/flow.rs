//! A distributor's stock reaching customers. Needs `TEST_DATABASE_URL`.
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_distributors::{Distributors, staff};
use uuid::Uuid;

async fn member(db: &PgPool, handle: Option<&str>) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    if let Some(handle) = handle {
        sqlx::query("INSERT INTO core.profile (account_id, handle, listed) VALUES ($1, $2, true)")
            .bind(id)
            .bind(handle)
            .execute(db)
            .await
            .unwrap();
    }
    id
}

#[tokio::test]
async fn stock_reaches_customers_once_and_strangers_see_nothing() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let shop = Distributors::new(db.clone());
    let seller = member(&db, None).await;
    let handle = format!("c{}", &Uuid::new_v4().simple().to_string()[..12]);
    let customer = member(&db, Some(&handle)).await;
    let stranger = member(&db, None).await;

    // Not a distributor yet: nothing moves.
    assert_eq!(shop.make_voucher(seller, 1_000, "", "x").await.unwrap_err().0, StatusCode::FORBIDDEN);
    shop.apply(seller, "Seller", "@seller", "Top-ups", "").await.unwrap();
    assert_eq!(
        shop.apply(seller, "Seller", "@seller", "Top-ups", "").await.unwrap_err().0,
        StatusCode::CONFLICT
    );
    let application: Uuid = sqlx::query_scalar("SELECT id FROM core.distributor_application WHERE account_id = $1")
        .bind(seller)
        .fetch_one(&db)
        .await
        .unwrap();
    let mut tx = db.begin().await.unwrap();
    staff::review_application(&mut tx, application, true, 800, "", Uuid::new_v4()).await.unwrap();
    tx.commit().await.unwrap();
    let bought = shop.buy(seller, 20_000, "Bank", &Uuid::new_v4().to_string(), "b").await.unwrap();
    assert_eq!(bought["price"], 18_400);
    let mut tx = db.begin().await.unwrap();
    staff::review_purchase(&mut tx, bought["purchaseId"].as_str().unwrap().parse().unwrap(), true, "", Uuid::new_v4())
        .await
        .unwrap();
    tx.commit().await.unwrap();

    // A send by handle, twice with the same key, moves once.
    for _ in 0..2 {
        shop.send(seller, &format!("@{handle}"), 3_000, "thanks", "s1").await.unwrap();
    }
    assert_eq!(tara_wallet::balance(&db, customer).await.unwrap().paid, 3_000);
    assert_eq!(tara_wallet::stock(&db, seller).await.unwrap(), 17_000);
    assert_eq!(shop.send(seller, "nobody-here", 1, "", "s2").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(
        shop.send(seller, &handle, 1_000_000, "", "s3").await.unwrap_err().0,
        StatusCode::PAYMENT_REQUIRED
    );

    // A voucher: redeemed once, by whoever has the code.
    let voucher = shop.make_voucher(seller, 5_000, "for Ko Ko", "v1").await.unwrap();
    let code = voucher["code"].as_str().unwrap().to_string();
    assert_eq!(
        shop.make_voucher(seller, 5_000, "for Ko Ko", "v1").await.unwrap()["code"],
        serde_json::Value::Null
    );
    assert_eq!(tara_wallet::stock(&db, seller).await.unwrap(), 12_000);
    assert_eq!(
        shop.redeem(stranger, "TARA-00000-00000-00000-00000").await.unwrap_err().0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(shop.redeem(stranger, &code.to_lowercase()).await.unwrap()["added"], 5_000);
    assert_eq!(shop.redeem(stranger, &code).await.unwrap()["redeemed"], false);
    assert_eq!(shop.redeem(customer, &code).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(tara_wallet::balance(&db, stranger).await.unwrap().paid, 5_000);

    // A cancelled voucher gives its stock back and cannot be used.
    let other = shop.make_voucher(seller, 2_000, "", "v2").await.unwrap();
    let id: Uuid = other["voucherId"].as_str().unwrap().parse().unwrap();
    assert_eq!(shop.cancel_voucher(stranger, id).await.unwrap_err().0, StatusCode::NOT_FOUND);
    shop.cancel_voucher(seller, id).await.unwrap();
    assert_eq!(shop.cancel_voucher(seller, id).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(
        shop.redeem(customer, other["code"].as_str().unwrap()).await.unwrap_err().0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(tara_wallet::stock(&db, seller).await.unwrap(), 12_000);

    shop.use_stock(seller, 2_000, "u1").await.unwrap();
    assert_eq!(tara_wallet::balance(&db, seller).await.unwrap().paid, 2_000);
    let history = shop.history(seller).await.unwrap();
    assert_eq!(history["customers"].as_array().unwrap().len(), 2);
    assert_eq!(shop.history(stranger).await.unwrap()["sends"].as_array().unwrap().len(), 0);
}
