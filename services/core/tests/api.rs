use std::sync::Arc;

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
    routing::post,
};
use serde_json::{Value, json};
use tara_core::{
    App,
    observe::Observer,
    router,
    tools::{AppManifest, Registry},
};
use tokio::sync::Semaphore;
use tower::ServiceExt;

const KEY: &str = "test-key-test-key";

fn state(apps: Value, slots: usize) -> Arc<App> {
    let apps: Vec<AppManifest> = serde_json::from_value(apps).unwrap();
    Arc::new(App {
        registry: Registry::new(apps).unwrap(),
        api_key: KEY.into(),
        observer: Observer::default(),
        slots: Semaphore::new(slots),
    })
}

fn app(apps: Value, slots: usize) -> Router {
    router(state(apps, slots))
}

async fn send(router: Router, path: &str, key: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(if body.is_some() { "POST" } else { "GET" })
        .uri(path)
        .header("authorization", format!("Bearer {key}"))
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |value| Body::from(value.to_string())))
        .unwrap();
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1_000_000).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn needs_a_key() {
    let (status, _) = send(app(json!([]), 1), "/v1/tools", "wrong", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn calls_a_built_in_tool() {
    let (status, body) = send(app(json!([]), 1), "/v1/tools/core.echo/call", KEY, Some(json!({ "a": 1 }))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["result"], json!({ "a": 1 }));
}

#[tokio::test]
async fn forwards_to_a_connected_app() {
    let service = Router::new().route(
        "/double",
        post(|Json(input): Json<Value>| async move { Json(json!({ "n": input["n"].as_i64().unwrap_or(0) * 2 })) }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/double", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });

    let apps = json!([{ "app": "math", "tools": [{ "name": "double", "description": "Doubles n", "url": url }] }]);
    let (_, listed) = send(app(apps.clone(), 1), "/v1/tools", KEY, None).await;
    assert_eq!(listed["tools"].as_array().unwrap().len(), 2);
    assert!(listed.to_string().find("127.0.0.1").is_none(), "tool addresses stay private");

    let (status, body) = send(app(apps, 1), "/v1/tools/math.double/call", KEY, Some(json!({ "n": 21 }))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["result"]["n"], 42);
}

#[tokio::test]
async fn refuses_unknown_tools_bad_input_and_overload() {
    let (unknown, _) = send(app(json!([]), 1), "/v1/tools/nope.x/call", KEY, Some(json!({}))).await;
    let (invalid, _) = send(app(json!([]), 1), "/v1/tools/core.echo/call", KEY, Some(json!([1]))).await;
    let (busy, _) = send(app(json!([]), 0), "/v1/tools/core.echo/call", KEY, Some(json!({}))).await;
    assert_eq!(
        (unknown, invalid, busy),
        (StatusCode::NOT_FOUND, StatusCode::BAD_REQUEST, StatusCode::TOO_MANY_REQUESTS)
    );
}

#[test]
fn an_app_cannot_take_over_the_core_name() {
    let apps: Vec<AppManifest> = serde_json::from_value(json!([{ "app": "core", "tools": [] }])).unwrap();
    assert!(Registry::new(apps).is_err());
}

#[tokio::test]
async fn refuses_a_body_that_is_too_large() {
    let (status, _) = send(app(json!([]), 1), "/v1/tools/core.echo/call", KEY, Some(json!({ "a": "x".repeat(300_000) }))).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
}

#[test]
fn plain_http_tools_must_be_on_this_machine() {
    let apps: Vec<AppManifest> =
        serde_json::from_value(json!([{ "app": "x", "tools": [{ "name": "y", "description": "", "url": "http://127.0.0.1.example.com/" }] }])).unwrap();
    assert!(Registry::new(apps).is_err());
}

#[tokio::test]
async fn the_public_port_has_no_admin_or_hq_routes() {
    for path in ["/v1/admin/stats", "/v1/admin/gateway", "/hq/me", "/hq/staff"] {
        let (status, _) = send(app(json!([]), 1), path, KEY, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
    }
}

#[tokio::test]
async fn tool_statistics_hold_no_arguments_or_invented_names() {
    let core = state(json!([]), 1);
    send(
        router(core.clone()),
        "/v1/tools/core.echo/call",
        KEY,
        Some(json!({ "secret": "do-not-record" })),
    )
    .await;
    send(router(core.clone()), "/v1/tools/made.up/call", KEY, Some(json!({}))).await;
    send(router(core.clone()), "/v1/tools", "wrong", None).await;
    let stats = serde_json::to_value(core.observer.snapshot()).unwrap();
    assert_eq!(stats["tools"]["core.echo"]["calls"], 1);
    assert_eq!(stats["unauthorized"], 1);
    assert_eq!(stats["recent"][0]["tool"], "(unknown)");
    assert!(!stats.to_string().contains("do-not-record") && !stats.to_string().contains("made.up"));
}
