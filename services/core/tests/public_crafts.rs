//! The crafts archive is public: anyone reads it signed out, and it says no more than the archive holds.
use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::Value;
use tara_core::public_crafts;
use tara_crafts::Crafts;
use tower::ServiceExt;

async fn get(crafts: Crafts, path: &str) -> (StatusCode, Value) {
    let response = public_crafts::router(crafts)
        .oneshot(Request::get(path).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), 1 << 22).await.unwrap();
    (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
}

#[tokio::test]
async fn anyone_reads_the_archive_signed_out() {
    let (status, list) = get(Crafts::open(), "/v1/public/crafts").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["total"], 80);
    assert_eq!(list["crafts"].as_array().unwrap().len(), 80);
    assert!(!list["countries"].as_array().unwrap().is_empty());

    let id = list["crafts"][0]["id"].as_str().unwrap().to_owned();
    let (status, craft) = get(Crafts::open(), &format!("/v1/public/crafts/{id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(craft["id"], id);

    let (status, found) = get(Crafts::open(), "/v1/public/crafts?q=zzzz-nothing").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(found["total"], 0);
}

#[tokio::test]
async fn a_bad_or_missing_craft_is_refused() {
    assert_eq!(get(Crafts::open(), "/v1/public/crafts/th-no-such-craft").await.0, StatusCode::NOT_FOUND);
    assert_eq!(get(Crafts::open(), "/v1/public/crafts/..%2Fetc").await.0, StatusCode::BAD_REQUEST);
    assert_eq!(get(Crafts::off(), "/v1/public/crafts").await.0, StatusCode::SERVICE_UNAVAILABLE);
}
