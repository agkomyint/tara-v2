use sqlx::PgPool;
use tara_db::StatusCode;
use tara_wallet::{FREE_WEEKLY, balance, charge_in, grant, hold, refund, refund_stale, settle};
use uuid::Uuid;

async fn account(db: &PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

async fn balances(db: &PgPool, id: Uuid) -> (i64, i64) {
    let b = balance(db, id).await.unwrap();
    (b.free, b.paid)
}

#[tokio::test]
async fn free_is_spent_first_and_the_unused_part_returns_to_paid_first() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let user = account(&db).await;
    grant(&db, user, 1_000, "a", "test").await.unwrap();
    let held = hold(&db, user, "r1", "ai", FREE_WEEKLY + 300, true).await.unwrap();
    assert_eq!(balances(&db, user).await, (0, 700));
    assert_eq!(settle(&db, held, 4_900).await.unwrap(), 4_900);
    assert_eq!(balances(&db, user).await, (100, 1_000));
    // A second settle or a refund changes nothing.
    assert_eq!(settle(&db, held, 1).await.unwrap(), 4_900);
    refund(&db, held).await.unwrap();
    assert_eq!(balances(&db, user).await, (100, 1_000));
}

#[tokio::test]
async fn without_free_credit_only_paid_is_touched() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let user = account(&db).await;
    assert_eq!(hold(&db, user, "r1", "ai", 1, false).await.unwrap_err().0, StatusCode::PAYMENT_REQUIRED);
    grant(&db, user, 500, "a", "test").await.unwrap();
    let held = hold(&db, user, "r2", "ai", 200, false).await.unwrap();
    // The provider used more than was held: take what the balance covers, never free credit.
    assert_eq!(settle(&db, held, 900).await.unwrap(), 500);
    assert_eq!(balances(&db, user).await, (FREE_WEEKLY, 0));
}

#[tokio::test]
async fn keys_count_once() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let user = account(&db).await;
    assert!(grant(&db, user, 100, "order-1", "test").await.unwrap());
    assert!(!grant(&db, user, 100, "order-1", "test").await.unwrap());
    hold(&db, user, "r", "ai", 10, false).await.unwrap();
    assert_eq!(hold(&db, user, "r", "ai", 10, false).await.unwrap_err().0, StatusCode::CONFLICT);
    assert_eq!(balances(&db, user).await, (FREE_WEEKLY, 90));
}

#[tokio::test]
async fn parallel_requests_cannot_overspend() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let user = account(&db).await;
    grant(&db, user, 100, "a", "test").await.unwrap();
    let mut tasks = Vec::new();
    for n in 0..20 {
        let db = db.clone();
        tasks.push(tokio::spawn(async move { hold(&db, user, &format!("r{n}"), "ai", 10, false).await.is_ok() }));
    }
    let mut accepted = 0;
    for task in tasks {
        accepted += usize::from(task.await.unwrap());
    }
    assert_eq!(accepted, 10);
    assert_eq!(balances(&db, user).await.1, 0);
}

#[tokio::test]
async fn an_old_window_resets_and_does_not_take_refunds() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let user = account(&db).await;
    let held = hold(&db, user, "r1", "ai", 1_000, true).await.unwrap();
    sqlx::query("UPDATE core.wallet SET free_since = now() - interval '8 days' WHERE account_id = $1")
        .bind(user)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(balances(&db, user).await.0, FREE_WEEKLY);
    hold(&db, user, "r2", "ai", 200, true).await.unwrap();
    refund(&db, held).await.unwrap();
    assert_eq!(balances(&db, user).await.0, FREE_WEEKLY - 200);
}

#[tokio::test]
async fn a_dead_request_is_refunded_and_the_ledger_cannot_be_edited() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let user = account(&db).await;
    grant(&db, user, 100, "a", "test").await.unwrap();
    let held = hold(&db, user, "r", "ai", 40, false).await.unwrap();
    sqlx::query("UPDATE core.operation SET created_at = now() - interval '2 hours' WHERE id = $1")
        .bind(held)
        .execute(&db)
        .await
        .unwrap();
    refund_stale(&db).await.unwrap();
    assert_eq!(balances(&db, user).await.1, 100);
    let edit = sqlx::query("UPDATE core.ledger SET delta = 1 WHERE account_id = $1")
        .bind(user)
        .execute(&db)
        .await;
    assert!(edit.is_err());
    let sum: i64 = sqlx::query_scalar("SELECT sum(delta)::bigint FROM core.ledger WHERE account_id = $1 AND pool = 'paid'")
        .bind(user)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(sum, 100, "the ledger adds up to the balance");
}

#[tokio::test]
async fn a_fixed_price_takes_paid_credit_once_with_what_it_bought() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let user = account(&db).await;
    let charge = async |key: &str, keep: bool| {
        let mut tx = db.begin().await.unwrap();
        let fresh = charge_in(&mut tx, user, 300, key, "server_term").await;
        if keep && fresh.is_ok() {
            tx.commit().await.unwrap();
        }
        fresh.map_err(|error| error.0)
    };
    // Free credit never pays.
    assert_eq!(charge("a", true).await, Err(StatusCode::PAYMENT_REQUIRED));
    grant(&db, user, 500, "g", "test").await.unwrap();
    // A caller that rolls back has charged nothing, and may use the key again.
    assert_eq!(charge("a", false).await, Ok(true));
    assert_eq!(balances(&db, user).await, (FREE_WEEKLY, 500));
    assert_eq!(charge("a", true).await, Ok(true));
    assert_eq!(charge("a", true).await, Ok(false));
    assert_eq!(balances(&db, user).await, (FREE_WEEKLY, 200));
    assert_eq!(charge("b", true).await, Err(StatusCode::PAYMENT_REQUIRED));
}
