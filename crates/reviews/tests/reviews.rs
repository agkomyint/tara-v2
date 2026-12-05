//! Against a real database, through the same actions Tara and programs use.
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_reviews::Reviews;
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

async fn run(reviews: &Reviews, who: Uuid, name: &str, arguments: Value) -> Result<Value, StatusCode> {
    let once = Uuid::new_v4().to_string();
    reviews.run(who, name, arguments, &once).await.map_err(|error| error.0)
}

/// A review of a thing nobody else's test uses, when `name` is.
fn hotel(name: &str) -> Value {
    json!({"kind": "hotel", "itemName": name, "place": "Bagan", "title": "Quiet", "body": "Slept well.", "stars": 4,
        "pros": ["quiet"], "price": {"amount": 42.5, "currency": "usd"}})
}

async fn found(reviews: &Reviews, who: Uuid, query: &str) -> Vec<Value> {
    run(reviews, who, "search_reviews", json!({"query": query})).await.unwrap()["reviews"]
        .as_array()
        .unwrap()
        .clone()
}

#[tokio::test]
async fn a_review_is_read_by_all_and_changed_by_its_writer_only() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let (writer, reader) = (member(&db, "Mya Win").await, member(&db, "Reader").await);
    let name = format!("Sakura {}", Uuid::new_v4().simple());
    let posted = reviews.run(writer, "post_review", hotel(&name), "same").await.unwrap();
    // The same request again posts nothing new.
    assert_eq!(reviews.run(writer, "post_review", hotel(&name), "same").await.unwrap(), posted);
    let (id, item) = (posted["reviewId"].clone(), posted["item"].clone());

    let seen = found(&reviews, reader, &format!("{name} quiet")).await;
    assert_eq!(seen.len(), 1);
    assert_eq!((&seen[0]["author"]["name"], &seen[0]["mine"]), (&json!("Mya"), &json!(false)));
    assert_eq!(seen[0]["price"], json!({"amount": 42.5, "currency": "USD"}));
    let text = seen[0].to_string();
    assert!(!text.contains("test.local") && !text.contains(&writer.to_string()), "nothing that says who");
    assert!(found(&reviews, reader, &format!("{name} noisy")).await.is_empty());
    assert!(found(&reviews, reader, &format!("{name} %")).await.is_empty(), "no pattern characters");

    // The same thing written differently shares the page.
    let again = run(&reviews, reader, "post_review", hotel(&name.to_uppercase())).await.unwrap();
    assert_eq!(again["item"], item);
    let page = run(&reviews, reader, "read_reviews", json!({"item": item})).await.unwrap();
    assert_eq!((&page["item"]["count"], &page["item"]["average"]), (&json!(2), &json!(4.0)));

    let change = |fields: Value| {
        let mut change = fields;
        change["reviewId"] = id.clone();
        change
    };
    assert_eq!(
        run(&reviews, reader, "update_review", change(json!({"stars": 1}))).await,
        Err(StatusCode::NOT_FOUND)
    );
    run(&reviews, writer, "update_review", change(json!({"anonymous": true, "price": null})))
        .await
        .unwrap();
    let mine = run(&reviews, writer, "list_my_reviews", json!({})).await.unwrap();
    assert_eq!(
        (&mine["reviews"][0]["author"]["name"], &mine["reviews"][0]["price"]),
        (&json!("Anonymous"), &Value::Null)
    );
    assert_eq!((&mine["reviews"][0]["stars"], &mine["reviews"][0]["pros"]), (&json!(4), &json!(["quiet"])));

    let down = run(&reviews, writer, "update_review", change(json!({"archived": true}))).await.unwrap();
    assert_eq!(down["status"], "archived");
    assert_eq!(found(&reviews, reader, &name).await.len(), 1);
    let back = run(&reviews, writer, "update_review", change(json!({"archived": false}))).await.unwrap();
    assert_eq!(back["status"], "live");

    for refused in [json!({"stars": 6}), json!({"title": " "}), json!({"kind": "stock"}), json!({"itemName": "!!!"})] {
        assert_eq!(run(&reviews, writer, "update_review", change(refused)).await, Err(StatusCode::BAD_REQUEST));
    }
}

#[tokio::test]
async fn three_different_people_hide_a_review_and_editing_does_not_bring_it_back() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Writer").await;
    let name = format!("Lotus {}", Uuid::new_v4().simple());
    let posted = run(&reviews, writer, "post_review", hotel(&name)).await.unwrap();
    let (id, item) = (posted["reviewId"].clone(), posted["item"].clone());
    let report = json!({"reviewId": id, "reason": "made up"});
    assert_eq!(run(&reviews, writer, "report_review", report.clone()).await, Err(StatusCode::BAD_REQUEST));

    let first = member(&db, "One").await;
    for _ in 0..3 {
        run(&reviews, first, "report_review", report.clone()).await.unwrap();
    }
    assert_eq!(found(&reviews, first, &name).await.len(), 1, "one person counts once");
    for other in ["Two", "Three"] {
        run(&reviews, member(&db, other).await, "report_review", report.clone()).await.unwrap();
    }
    assert!(found(&reviews, first, &name).await.is_empty());
    assert_eq!(run(&reviews, first, "read_reviews", json!({"item": item})).await, Err(StatusCode::NOT_FOUND));
    let late = member(&db, "Late").await;
    assert_eq!(run(&reviews, late, "report_review", report).await, Err(StatusCode::NOT_FOUND));

    for archived in [true, false] {
        let change = json!({"reviewId": id, "archived": archived, "title": "Edited"});
        assert_eq!(run(&reviews, writer, "update_review", change).await.unwrap()["status"], "hidden");
    }
}
