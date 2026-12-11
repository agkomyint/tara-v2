//! Reads against a real LSI database. Set `LSI_TEST_DATABASE_URL` (read-only use: nothing here writes); without it they return early.
use serde_json::json;
use tara_lsi::Lsi;
use uuid::Uuid;

async fn lsi() -> Option<Lsi> {
    let url = std::env::var("LSI_TEST_DATABASE_URL").ok()?;
    Some(Lsi::new(Some(tara_db::connect(&url, 2).await.unwrap())))
}

#[tokio::test]
async fn reads_find_published_research_and_nothing_else() {
    let Some(lsi) = lsi().await else { return };
    let me = Uuid::new_v4();
    let domains = lsi.run(me, "lsi_domains", json!({}), "a").await.unwrap();
    assert!(domains["domains"].as_array().unwrap().len() > 10);
    let found = lsi.run(me, "lsi_search", json!({"limit": 3}), "b").await.unwrap();
    let first = found["results"][0]["id"].as_str().unwrap().to_owned();
    let one = lsi.run(me, "lsi_read", json!({"id": first}), "c").await.unwrap();
    assert_eq!(one["id"], first.as_str());
    assert!(one["findings"].is_array());
    assert_eq!(
        lsi.run(me, "lsi_read", json!({"id": "LSI-R-999999"}), "d").await.unwrap_err().0,
        tara_db::StatusCode::NOT_FOUND
    );
    let open = lsi.run(me, "lsi_questions", json!({"status": "open", "limit": 2}), "e").await.unwrap();
    assert_eq!(open["questions"].as_array().unwrap().len(), 2);
    let similar = lsi
        .run(me, "lsi_novelty", json!({"text": "language model benchmark evaluation"}), "f")
        .await
        .unwrap();
    assert!(!similar["similar"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn without_a_database_every_call_says_it_is_off() {
    let error = Lsi::new(None).run(Uuid::new_v4(), "lsi_domains", json!({}), "x").await.unwrap_err();
    assert_eq!(error.0, tara_db::StatusCode::SERVICE_UNAVAILABLE);
}
