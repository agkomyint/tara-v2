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

    for refused in [
        json!({"stars": 6}),
        json!({"title": " "}),
        json!({"kind": "UPPER CASE!"}),
        json!({"itemName": "!!!"}),
    ] {
        assert_eq!(run(&reviews, writer, "update_review", change(refused)).await, Err(StatusCode::BAD_REQUEST));
    }
}

#[tokio::test]
async fn kind_is_free_text_and_suggested_from_similar_names() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Satoshi").await;
    let name = format!("Bitcoin {}", Uuid::new_v4().simple());

    // Mixed case and padding normalize to the tag.
    let posted = run(
        &reviews,
        writer,
        "post_review",
        json!({"kind": " Crypto ", "itemName": name, "title": "Sound", "body": "Hard money.", "stars": 5}),
    )
    .await
    .unwrap();
    assert!(posted["item"].as_str().unwrap().starts_with("crypto-"), "item address carries the kind");

    // Filtering by kind normalizes too.
    let filtered = run(&reviews, writer, "search_reviews", json!({"query": name, "kind": "CRYPTO"})).await.unwrap()["reviews"]
        .as_array()
        .unwrap()
        .len();
    assert_eq!(filtered, 1);
    assert_eq!(
        run(&reviews, writer, "search_reviews", json!({"query": name, "kind": "hotel"})).await.unwrap()["reviews"]
            .as_array()
            .unwrap()
            .len(),
        0
    );

    // A later writer asking about the same name is pointed at crypto.
    let suggestions = run(&reviews, writer, "suggest_kind", json!({"itemName": name.to_lowercase()})).await.unwrap()["suggestions"].clone();
    assert_eq!(suggestions[0]["kind"], json!("crypto"));
    let kinds = run(&reviews, writer, "list_kinds", json!({})).await.unwrap()["kinds"].clone();
    assert!(kinds.as_array().unwrap().iter().any(|entry| entry["kind"] == json!("crypto")));

    // Tags stay strict once lowercased: empty, too long, and anything outside [a-z0-9-] fails.
    for bad_kind in [json!(""), json!("has space"), json!("under_score"), json!("a".repeat(31))] {
        assert_eq!(
            run(
                &reviews,
                writer,
                "post_review",
                json!({"kind": bad_kind, "itemName": name, "title": "No", "body": "No.", "stars": 1}),
            )
            .await,
            Err(StatusCode::BAD_REQUEST),
            "kind {bad_kind} is refused"
        );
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

#[tokio::test]
async fn dimensions_context_and_recommendation_round_trip() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Holder").await;
    let name = format!("Solana {}", Uuid::new_v4().simple());

    let posted = run(
        &reviews,
        writer,
        "post_review",
        json!({"kind": "chain", "itemName": name, "title": "Fast", "body": "Cheap fees.", "stars": 5,
            "context": {"relationship": "holder", "duration": "2 years", "firstHand": true},
            "recommendation": "recommend",
            "dimensions": [{"id": "fees", "score": 5, "note": "Sub-cent"}, {"id": "technology", "score": 4}],
            "experienceDate": "2024-05-01"}),
    )
    .await
    .unwrap();
    let seen = found(&reviews, writer, &name).await;
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0]["recommendation"], json!("recommend"));
    assert_eq!(seen[0]["experienceDate"], json!("2024-05-01"));
    assert_eq!(seen[0]["context"], json!({"relationship": "holder", "duration": "2 years", "firstHand": true}));
    assert_eq!(seen[0]["dimensions"][0], json!({"id": "fees", "score": 5, "note": "Sub-cent"}));
    assert_eq!(posted["item"], seen[0]["item"]);

    for bad in [
        json!({"dimensions": [{"id": "fees", "score": 6}]}),
        json!({"dimensions": [{"id": "fees", "score": 5}, {"id": "fees", "score": 4}]}),
        json!({"dimensions": [{"id": "has space", "score": 5}]}),
        json!({"recommendation": "maybe"}),
        json!({"experienceDate": "05/01/2024"}),
        json!({"experienceDate": "2024-13-01"}),
        json!({"context": {"relationship": "x".repeat(61)}}),
    ] {
        let mut review = json!({"kind": "chain", "itemName": name, "title": "No", "body": "No.", "stars": 1});
        for (key, value) in bad.as_object().unwrap() {
            review[key] = value.clone();
        }
        assert_eq!(run(&reviews, writer, "post_review", review).await, Err(StatusCode::BAD_REQUEST));
    }

    // Drafts carry the structured fields through to the published review.
    let draft = run(
        &reviews,
        writer,
        "save_draft",
        json!({"kind": "chain", "itemName": name, "title": "Drafted", "body": "Later.", "stars": 4,
            "recommendation": "neutral", "dimensions": [{"id": "fees", "score": 4}]}),
    )
    .await
    .unwrap();
    let published = reviews
        .run(writer, "publish_draft", json!({"draftId": draft["draft"]["id"]}), &Uuid::new_v4().to_string())
        .await
        .unwrap();
    let page = run(&reviews, writer, "read_reviews", json!({"item": published["item"]})).await.unwrap();
    let mine = page["reviews"]
        .as_array()
        .unwrap()
        .iter()
        .find(|review| review["title"] == json!("Drafted"))
        .unwrap();
    assert_eq!(mine["recommendation"], json!("neutral"));
    assert_eq!(mine["dimensions"], json!([{"id": "fees", "score": 4, "note": ""}]));
}

#[tokio::test]
async fn drafts_save_resume_publish_and_delete() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Drafter").await;
    let name = format!("Anza {}", Uuid::new_v4().simple());

    // A half-written thought saves without complaint.
    let saved = run(&reviews, writer, "save_draft", json!({"itemName": name})).await.unwrap();
    let id = saved["draft"]["id"].clone();
    let listed = run(&reviews, writer, "list_drafts", json!({})).await.unwrap();
    assert_eq!(listed["drafts"].as_array().unwrap().len(), 1);

    // Publishing the unfinished fails; nothing is posted.
    assert_eq!(
        reviews
            .run(writer, "publish_draft", json!({"draftId": id}), "once-1")
            .await
            .map_err(|error| error.0),
        Err(StatusCode::BAD_REQUEST)
    );

    // Finish it and publish: the draft is gone, the review is live.
    run(
        &reviews,
        writer,
        "save_draft",
        json!({"draftId": id, "kind": "company", "itemName": name, "title": "Ships", "body": "Fast.", "stars": 5}),
    )
    .await
    .unwrap();
    let (first, second) = (
        reviews.run(writer, "publish_draft", json!({"draftId": id}), "once-1").await.unwrap(),
        reviews.run(writer, "publish_draft", json!({"draftId": id}), "once-1").await.unwrap(),
    );
    assert_eq!(first, second, "same once posts nothing twice");
    assert!(first["item"].as_str().unwrap().starts_with("company-"));
    assert!(
        run(&reviews, writer, "list_drafts", json!({})).await.unwrap()["drafts"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(found(&reviews, writer, &name).await.len(), 1);

    // Someone else's draft is not theirs to see, change, post or throw away.
    let stranger = member(&db, "Stranger").await;
    let other = run(&reviews, stranger, "save_draft", json!({"itemName": name})).await.unwrap()["draft"]["id"].clone();
    for (tool, args) in [
        ("save_draft", json!({"draftId": other, "title": "Mine"})),
        ("publish_draft", json!({"draftId": other})),
        ("delete_draft", json!({"draftId": other})),
    ] {
        assert_eq!(run(&reviews, writer, tool, args).await, Err(StatusCode::NOT_FOUND));
    }
    assert_eq!(
        run(&reviews, stranger, "delete_draft", json!({"draftId": other})).await.unwrap(),
        json!({"deleted": true})
    );
}

#[tokio::test]
async fn edits_are_kept_as_history_for_auditing() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Editor").await;
    let name = format!("Anvil {}", Uuid::new_v4().simple());

    let posted = run(
        &reviews,
        writer,
        "post_review",
        json!({"kind": "product", "itemName": name, "title": "First", "body": "One.", "stars": 4}),
    )
    .await
    .unwrap();
    let id = posted["reviewId"].clone();
    assert!(
        run(&reviews, writer, "review_history", json!({"reviewId": id})).await.unwrap()["versions"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(found(&reviews, writer, &name).await[0]["edited"], json!(false));

    let change = |fields: Value| {
        let mut change = fields;
        change["reviewId"] = id.clone();
        change
    };
    run(&reviews, writer, "update_review", change(json!({"title": "Second", "stars": 5})))
        .await
        .unwrap();
    run(&reviews, writer, "update_review", change(json!({"body": "Three."}))).await.unwrap();

    let versions = run(&reviews, writer, "review_history", json!({"reviewId": id})).await.unwrap()["versions"].clone();
    let versions = versions.as_array().unwrap();
    assert_eq!(versions.len(), 2);
    assert_eq!(
        (&versions[0]["title"], &versions[0]["body"], &versions[0]["stars"]),
        (&json!("Second"), &json!("One."), &json!(5))
    );
    assert_eq!(
        (&versions[1]["title"], &versions[1]["body"], &versions[1]["stars"]),
        (&json!("First"), &json!("One."), &json!(4))
    );
    assert!(versions.iter().all(|version| version["editedAt"].is_string()));
    assert_eq!(found(&reviews, writer, &name).await[0]["edited"], json!(true));

    // Someone else's history does not open.
    assert_eq!(
        run(&reviews, member(&db, "Stranger").await, "review_history", json!({"reviewId": id})).await,
        Err(StatusCode::NOT_FOUND)
    );
}

#[tokio::test]
async fn entity_info_can_be_filled_in_but_not_with_contact_data() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Editor").await;
    let name = format!("Acme {}", Uuid::new_v4().simple());

    run(
        &reviews,
        writer,
        "post_review",
        json!({"kind": "company", "itemName": name, "title": "Fine", "body": "Solid.", "stars": 4}),
    )
    .await
    .unwrap();
    let entities = run(&reviews, writer, "search_entities", json!({"query": name})).await.unwrap()["entities"].clone();
    let id = entities[0]["id"].clone();
    let page = run(
        &reviews,
        writer,
        "update_entity",
        json!({"id": id, "description": "Makes anvils.", "website": "https://acme.test", "location": "Bagan"}),
    )
    .await
    .unwrap();
    assert_eq!(page["entity"]["description"], json!("Makes anvils."));
    assert_eq!(page["entity"]["website"], json!("https://acme.test"));
    assert_eq!(page["entity"]["location"], json!("Bagan"));

    for bad in [
        json!({"id": id, "website": "not a url"}),
        json!({"id": id, "website": "ftp://acme.test/x"}),
        json!({"id": id, "description": "x".repeat(2001)}),
    ] {
        assert_eq!(run(&reviews, writer, "update_entity", bad).await, Err(StatusCode::BAD_REQUEST));
    }
    assert_eq!(
        run(&reviews, writer, "update_entity", json!({"id": Uuid::new_v4()})).await,
        Err(StatusCode::NOT_FOUND)
    );

    // Person pages take a description and a portfolio link, never a location.
    let person = format!("Jane Doe {}", Uuid::new_v4().simple());
    run(
        &reviews,
        writer,
        "post_review",
        json!({"kind": "person", "itemName": person, "title": "Sharp", "body": "Great collaborator.", "stars": 5}),
    )
    .await
    .unwrap();
    let people = run(&reviews, writer, "search_entities", json!({"query": person, "type": "person"}))
        .await
        .unwrap()["entities"]
        .clone();
    let person_id = people[0]["id"].clone();
    run(
        &reviews,
        writer,
        "update_entity",
        json!({"id": person_id, "description": "Designer.", "website": "https://jane.test"}),
    )
    .await
    .unwrap();
    assert_eq!(
        run(&reviews, writer, "update_entity", json!({"id": person_id, "location": "Yangon"})).await,
        Err(StatusCode::BAD_REQUEST)
    );

    // A child page shows under its parent; loops and self-parents are refused.
    let child = format!("Acme Anvil {}", Uuid::new_v4().simple());
    run(
        &reviews,
        writer,
        "post_review",
        json!({"kind": "product", "itemName": child, "title": "Heavy", "body": "Very heavy.", "stars": 5}),
    )
    .await
    .unwrap();
    let children = run(&reviews, writer, "search_entities", json!({"query": child})).await.unwrap()["entities"].clone();
    let child_id = children[0]["id"].clone();
    run(&reviews, writer, "update_entity", json!({"id": child_id, "parentEntityId": id}))
        .await
        .unwrap();
    let parent = run(&reviews, writer, "read_entity", json!({"id": id})).await.unwrap();
    assert!(parent["related"].as_array().unwrap().iter().any(|entry| entry["id"] == child_id));
    for bad in [
        json!({"id": id, "parentEntityId": child_id}),
        json!({"id": id, "parentEntityId": id}),
        json!({"id": child_id, "parentEntityId": Uuid::new_v4()}),
    ] {
        assert_eq!(run(&reviews, writer, "update_entity", bad).await, Err(StatusCode::BAD_REQUEST));
    }
}

#[tokio::test]
async fn reviews_with_the_same_name_share_one_entity() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Founder").await;
    let name = format!("Nvidia {}", Uuid::new_v4().simple());

    let first = run(
        &reviews,
        writer,
        "post_review",
        json!({"kind": "company", "itemName": name, "title": "Great", "body": "Good chips.", "stars": 5}),
    )
    .await
    .unwrap();
    assert!(first["item"].as_str().unwrap().starts_with("company-"));

    let entities = run(&reviews, writer, "search_entities", json!({"query": name})).await.unwrap()["entities"].clone();
    assert_eq!(entities.as_array().unwrap().len(), 1);
    assert_eq!(entities[0]["type"], json!("company"));
    let id = entities[0]["id"].clone();

    // A second writer naming it in other capitals lands on the same page.
    run(
        &reviews,
        member(&db, "Analyst").await,
        "post_review",
        json!({"kind": "company", "itemName": name.to_uppercase(), "title": "Fine", "body": "Solid.", "stars": 4}),
    )
    .await
    .unwrap();
    // An explicit page id is honored, and the slug address opens the same page.
    run(
        &reviews,
        member(&db, "Holder").await,
        "post_review",
        json!({"kind": "company", "entityId": id, "itemName": name, "title": "Held", "body": "Kept.", "stars": 5}),
    )
    .await
    .unwrap();
    let page = run(&reviews, writer, "read_entity", json!({"id": id})).await.unwrap();
    assert_eq!(page["reviews"].as_array().unwrap().len(), 3);
    assert_eq!(page["entity"]["reviewCount"], json!(3));
    let by_slug = run(&reviews, writer, "read_entity", json!({"slug": first["item"]})).await.unwrap();
    assert_eq!(by_slug["entity"]["id"], id);

    // A closed page refuses new reviews pointing at it.
    sqlx::query("UPDATE core.entity SET status = 'merged' WHERE id = $1")
        .bind(Uuid::parse_str(id.as_str().unwrap()).unwrap())
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(
        run(
            &reviews,
            writer,
            "post_review",
            json!({"kind": "company", "entityId": by_slug["entity"]["id"], "itemName": name, "title": "No", "body": "No.", "stars": 1}),
        )
        .await,
        Err(StatusCode::BAD_REQUEST)
    );
}

#[tokio::test]
async fn the_public_sees_five_live_reviews_and_a_link_but_no_one_behind_them() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let reviews = Reviews::new(db.clone());
    let writer = member(&db, "Mya Win").await;
    let mut first = None;
    for n in 0..7 {
        let name = format!("Public {n} {}", Uuid::new_v4().simple());
        let posted = run(&reviews, writer, "post_review", hotel(&name)).await.unwrap();
        first.get_or_insert(posted["reviewId"].as_str().unwrap().to_owned());
    }
    let latest = reviews.public_latest().await.unwrap();
    assert_eq!(latest.len(), 5, "no more than five without signing in");
    let text = serde_json::to_string(&latest).unwrap();
    assert!(!text.contains("test.local") && !text.contains(&writer.to_string()) && !text.contains("\"mine\":true"));
    assert!(latest.iter().all(|r| r.author.image.is_none() && r.entity_id.is_none()));

    // A link works while the review is live and is a 404 once it is taken down, or if it never existed.
    let id: Uuid = first.unwrap().parse().unwrap();
    let (one, about, _) = reviews.public_one(id).await.unwrap();
    assert_eq!((one.id, about.count), (id, 1));
    run(&reviews, writer, "update_review", json!({"reviewId": id, "archived": true})).await.unwrap();
    assert_eq!(reviews.public_one(id).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(reviews.public_one(Uuid::new_v4()).await.unwrap_err().0, StatusCode::NOT_FOUND);
}
