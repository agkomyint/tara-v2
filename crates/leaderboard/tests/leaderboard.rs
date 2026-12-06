//! Against a real database, through the same actions Tara and programs use.
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_leaderboard::Leaderboard;
use uuid::Uuid;

async fn member(db: &PgPool, name: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, $2, $3, true)")
        .bind(id)
        .bind(name)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

async fn said(db: &PgPool, who: Uuid, times: i32, days_ago: i32) {
    let chat = Uuid::new_v4();
    sqlx::query("INSERT INTO core.chat (id, account_id, title) VALUES ($1, $2, 'c')")
        .bind(chat)
        .bind(who)
        .execute(db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO core.turn (id, chat_id, account_id, model, status, created_at)
         SELECT gen_random_uuid(), $1, $2, 'm', 'done', now() - make_interval(days => $4) FROM generate_series(1, $3)",
    )
    .bind(chat)
    .bind(who)
    .bind(times)
    .bind(days_ago)
    .execute(db)
    .await
    .unwrap();
}

async fn reviewed(db: &PgPool, who: Uuid, item: &str, anonymous: bool) {
    sqlx::query(
        "INSERT INTO core.review (id, author_id, kind, item_name, item, title, body, stars, anonymous, once)
         VALUES (gen_random_uuid(), $1, 'food', $2, $2, 't', 'b', 4, $3, gen_random_uuid()::text)",
    )
    .bind(who)
    .bind(item)
    .bind(anonymous)
    .execute(db)
    .await
    .unwrap();
}

async fn read(boards: &Leaderboard, who: Uuid, board: &str, period: &str) -> Value {
    boards.run(who, "read_leaderboard", json!({"board": board, "period": period})).await.unwrap()
}

/// The reader's own place, listed or below the list.
fn mine(board: &Value) -> Option<&Value> {
    board["entries"]
        .as_array()
        .unwrap()
        .iter()
        .chain([&board["me"]])
        .find(|entry| entry["me"] == true)
}

#[tokio::test]
async fn scores_are_counted_and_a_name_shows_only_when_asked() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let boards = Leaderboard::new(db.clone());
    let (busy, reader) = (member(&db, "Busy Bee").await, member(&db, "Reader").await);
    // Enough to be first whatever else the database holds.
    said(&db, busy, 5000, 0).await;
    said(&db, busy, 3, 20).await;
    reviewed(&db, busy, "a", false).await;
    reviewed(&db, busy, "a", false).await;
    reviewed(&db, busy, "b", true).await;

    let value = |board: &Value| mine(board).unwrap()["value"].as_i64().unwrap();
    assert_eq!(value(&read(&boards, busy, "tara", "week").await), 5000);
    assert_eq!(value(&read(&boards, busy, "tara", "month").await), 5003);
    // One thing reviewed twice counts once, and the nameless review not at all.
    assert_eq!(value(&read(&boards, busy, "reviews", "all").await), 1);
    assert_eq!(value(&read(&boards, busy, "overall", "week").await), 5005);
    assert!(mine(&read(&boards, reader, "overall", "week").await).is_none(), "nothing done, not on it");

    let first = |board: Value| board["entries"][0].clone();
    let hidden = first(read(&boards, reader, "tara", "week").await);
    assert_eq!(
        (&hidden["name"], &hidden["handle"], &hidden["rank"]),
        (&json!("Member"), &Value::Null, &json!(1))
    );
    assert!(!hidden.to_string().contains(&busy.to_string()));

    boards.run(busy, "set_leaderboard_name", json!({"shown": true})).await.unwrap();
    sqlx::query("INSERT INTO core.profile (account_id, handle, listed) VALUES ($1, $2, true)")
        .bind(busy)
        .bind(format!("bee{}", &busy.simple().to_string()[..12]))
        .execute(&db)
        .await
        .unwrap();
    let named = first(read(&boards, reader, "tara", "week").await);
    assert_eq!(named["name"], "Busy Bee");
    assert!(named["handle"].as_str().unwrap().starts_with("bee"));
    assert_eq!(read(&boards, busy, "tara", "week").await["shown"], true);

    // Across a block the name goes again.
    sqlx::query("INSERT INTO core.block (blocker_id, blocked_id) VALUES ($1, $2)")
        .bind(busy)
        .bind(reader)
        .execute(&db)
        .await
        .unwrap();
    let blocked = first(read(&boards, reader, "tara", "week").await);
    assert_eq!((&blocked["name"], &blocked["handle"]), (&json!("Member"), &Value::Null));

    // A closed account leaves the board.
    sqlx::query("UPDATE core.account SET active = false WHERE id = $1")
        .bind(busy)
        .execute(&db)
        .await
        .unwrap();
    assert!(mine(&read(&boards, busy, "tara", "week").await).is_none());
    assert!(boards.run(reader, "read_leaderboard", json!({"board": "money"})).await.is_err());
}
