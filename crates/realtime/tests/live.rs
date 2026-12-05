//! Who may listen, what a screen is given, and what is sent to Supabase (a stand-in on this machine).
use std::time::Duration;

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
    routing::post,
};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_realtime::{Realtime, router};
use tokio::sync::mpsc;
use tower::ServiceExt;
use uuid::Uuid;

// A throwaway key pair made for these tests. It opens nothing.
const X: &str = "YWWdPe8IMdkXyDTwK9_ZtvLQ5VXZBAjBGsDB40H0IWU";
const Y: &str = "2IjliB4WgBjq5MqyJj3UKv_HlYLg1-daGu7Dbuvy5I4";
const D: &str = "E_ZlxwbM-8GLWKyeVNjPgXaejQ04B7zZQC_L-uKNCfI";

fn configured(url: &str) -> Realtime {
    let jwk = json!({"kty": "EC", "crv": "P-256", "kid": "test-only", "x": X, "y": Y, "d": D}).to_string();
    let url = url.to_owned();
    Realtime::read(reqwest::Client::new(), move |name| match name {
        "SUPABASE_URL" => Some(url.clone()),
        "SUPABASE_PUBLISHABLE_KEY" => Some("publishable".into()),
        "SUPABASE_JWT_PRIVATE_JWK" => Some(jwk.clone()),
        _ => None,
    })
}

/// The claims, checked with the public half as Supabase would.
fn claims(token: &str, url: &str) -> Value {
    assert_eq!(decode_header(token).unwrap().kid.as_deref(), Some("test-only"));
    let mut rules = Validation::new(Algorithm::ES256);
    rules.set_audience(&["authenticated"]);
    rules.set_issuer(&[format!("{url}/auth/v1")]);
    decode::<Value>(token, &DecodingKey::from_ec_components(X, Y).unwrap(), &rules).unwrap().claims
}

#[test]
fn a_token_names_one_account_and_its_channel() {
    let account = Uuid::new_v4();
    let watch = configured("https://x.test/").watch(account).unwrap();
    assert_eq!((watch.url.as_str(), watch.topic), ("https://x.test", format!("inbox:{account}")));
    let said = claims(&watch.token, "https://x.test");
    assert_eq!((&said["sub"], &said["role"]), (&json!(account), &json!("authenticated")));
    assert_eq!(said["exp"].as_u64().unwrap() - said["iat"].as_u64().unwrap(), 600);
}

#[test]
fn it_is_off_without_all_three_or_with_a_bad_key() {
    assert!(!Realtime::off().on());
    assert!(!Realtime::read(reqwest::Client::new(), |_| None).on());
    assert!(!Realtime::read(reqwest::Client::new(), |_| Some("not a key".into())).on());
    assert!(Realtime::off().watch(Uuid::new_v4()).is_none());
}

#[tokio::test]
async fn a_ping_goes_to_each_private_channel_as_its_owner() {
    let (heard, mut hear) = mpsc::unbounded_channel::<(HeaderMap, Value)>();
    let supabase = Router::new().route(
        "/realtime/v1/api/broadcast",
        post(move |headers: HeaderMap, Json(body): Json<Value>| async move {
            heard.send((headers, body)).unwrap();
            StatusCode::ACCEPTED
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, supabase).await });

    let accounts = [Uuid::new_v4(), Uuid::new_v4()];
    configured(&url).ping(accounts, json!({"threadId": "t", "kind": "message"}));
    let mut topics = Vec::new();
    for _ in accounts {
        let (headers, body) = tokio::time::timeout(Duration::from_secs(5), hear.recv()).await.unwrap().unwrap();
        assert_eq!(headers["apikey"], "publishable");
        let token = headers[header::AUTHORIZATION].to_str().unwrap().strip_prefix("Bearer ").unwrap();
        let account = claims(token, &url)["sub"].as_str().unwrap().to_owned();
        let topic = format!("inbox:{account}");
        assert_eq!(
            body,
            json!({"messages": [{"topic": topic, "event": "ping", "payload": {"threadId": "t", "kind": "message"}, "private": true}]})
        );
        topics.push(topic);
    }
    topics.sort();
    let mut wanted = accounts.map(|account| format!("inbox:{account}"));
    wanted.sort();
    assert_eq!(topics, wanted);
}

async fn ask(db: PgPool, token: Option<&str>) -> (StatusCode, Value) {
    let auth = Auth::new(
        db,
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(b"unused")),
    );
    let mut request = Request::builder().uri("/v1/live");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let response = router(auth, configured("https://x.test"))
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn nobody_and_api_keys_get_no_token() {
    // Neither refusal needs the database, so none is connected.
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    for (token, wanted) in [
        (None, StatusCode::UNAUTHORIZED),
        (Some("not-a-token"), StatusCode::UNAUTHORIZED),
        (Some("tara_made-up-key"), StatusCode::FORBIDDEN),
    ] {
        let (status, body) = ask(db.clone(), token).await;
        assert_eq!(status, wanted);
        assert!(body.get("live").is_none());
    }
}
