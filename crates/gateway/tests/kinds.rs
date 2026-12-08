//! Everything that is not a chat: each kind is charged once, strangers are refused, and failures cost nothing.
//! Also the routing table in the database.
use std::sync::Arc;

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::Path,
    http::{HeaderMap, Request, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, add_key, encode};
use tara_gateway::{Gateway, build_providers, parse_routing, router};
use tara_wallet::balance;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

async fn invoke(Path(model): Path<String>, headers: HeaderMap, Json(_): Json<Value>) -> Response {
    assert_eq!(headers["authorization"], "Bearer provider-key");
    match model.as_str() {
        "amazon.titan-embed-text-v2:0" => ([("x-amzn-bedrock-input-token-count", "3")], Json(json!({"embedding": [1.0, 2.0]}))).into_response(),
        "ranker" => Json(json!({"results": [{"index": 1, "relevance_score": 0.9}]})).into_response(),
        "painter" => Json(json!({"images": ["aGk="], "seeds": [7]})).into_response(),
        "blocked" => Json(json!({"images": [], "finish_reasons": ["filtered"]})).into_response(),
        _ => (StatusCode::INTERNAL_SERVER_ERROR, "down").into_response(),
    }
}

async fn polly(headers: HeaderMap) -> &'static str {
    assert!(
        headers["authorization"]
            .to_str()
            .unwrap()
            .starts_with("AWS4-HMAC-SHA256 Credential=provider-key/")
    );
    "audio"
}

async fn searxng(headers: HeaderMap) -> Json<Value> {
    assert_eq!(headers["x-api-key"], "provider-key");
    Json(json!({"results": [{"title": "Rust", "url": "https://rust-lang.org", "content": "a language"}]}))
}

/// The made-up provider's address.
async fn upstream() -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new()
        .route("/model/{id}/invoke", post(invoke))
        .route("/v1/speech", post(polly))
        .route("/search", get(searxng));
    tokio::spawn(async move { axum::serve(listener, app).await });
    base
}

fn gateway(db: &PgPool, base: &str, routes: &[(&str, &str, &str, &str)], prices: Value, keyed: bool) -> (Arc<Gateway>, Auth) {
    let routes: Vec<Value> = routes
        .iter()
        .map(|(provider, alias, upstream, kind)| json!({"provider": provider, "alias": alias, "upstream_model": upstream, "kind": kind}))
        .collect();
    let config = json!({
        "providers": {
            "bedrock": {"base_url": base}, "polly": {"base_url": base, "api": "aws"},
            "search": {"base_url": base, "api": "searxng"},
        },
        "prices": prices,
        "routes": routes,
    });
    let config = parse_routing(&config.to_string()).unwrap();
    let env = |name: &str| (keyed && !name.ends_with("_BASE_URL") && !name.ends_with("_REGION")).then(|| "provider-key".into());
    let providers = build_providers(&config.providers, None, env).unwrap();
    let client = reqwest::Client::new();
    let jwt = Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET));
    let auth = Auth::new(db.clone(), client.clone(), jwt);
    (Arc::new(Gateway::new(db.clone(), auth.clone(), client, config, providers)), auth)
}

const ROUTES: [(&str, &str, &str, &str); 6] = [
    ("bedrock", "embed", "amazon.titan-embed-text-v2:0", "embedding"),
    ("bedrock", "rank", "ranker", "rerank"),
    ("bedrock", "paint", "painter", "image"),
    ("bedrock", "refused", "blocked", "image"),
    ("polly", "say", "neural", "speech"),
    ("search", "tara-search", "searxng", "search"),
];

fn prices() -> Value {
    // $1000 per million is 1 unit per token or character.
    let by_size = json!({"input_usd_per_million": "1000", "output_usd_per_million": "0"});
    json!({"embed": by_size, "say": by_size, "rank": {"request_millicredits": 7}, "paint": {"request_millicredits": 40},
        "refused": {"request_millicredits": 40}, "tara-search": {"request_millicredits": 5}})
}

async fn sign_in(db: &PgPool) -> (Uuid, String) {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
        .bind(user)
        .bind(format!("{user}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(user)
        .bind(session.to_string())
        .execute(db)
        .await
        .unwrap();
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 600;
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": exp});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    (user, encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap())
}

/// There is no free credit (one wallet): a person needs some before any call.
async fn fund(db: &PgPool, user: Uuid, amount: i64) {
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    tara_wallet::grant(db, user, amount, &format!("test-{user}"), "test").await.unwrap();
}

async fn send(app: &Router, token: &str, method: &str, path: &str, body: &Value) -> (StatusCode, Vec<u8>) {
    let mut request = Request::builder().method(method).uri(path);
    if !token.is_empty() {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    let response = app.clone().oneshot(request.body(Body::from(body.to_string())).unwrap()).await.unwrap();
    let status = response.status();
    (status, to_bytes(response.into_body(), 1 << 20).await.unwrap().to_vec())
}

/// One good request of every kind.
fn requests() -> [(&'static str, &'static str, Value); 5] {
    [
        ("POST", "/v1/embeddings", json!({"model": "embed", "input": ["a", "b"]})),
        ("POST", "/v1/rerank", json!({"model": "rank", "query": "q", "documents": ["a", "b"]})),
        ("POST", "/v1/images", json!({"model": "paint", "prompt": "a hill"})),
        ("POST", "/v1/audio/speech", json!({"model": "say", "input": "hello"})),
        ("GET", "/v1/search?q=rust", Value::Null),
    ]
}

#[tokio::test]
async fn every_kind_is_served_and_charged_once() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let base = upstream().await;
    let app = router(gateway(&db, &base, &ROUTES, prices(), true).0);
    let (user, token) = sign_in(&db).await;
    fund(&db, user, 10_000).await;

    let mut answers = Vec::new();
    for (method, path, body) in requests() {
        let (status, bytes) = send(&app, &token, method, path, &body).await;
        assert_eq!(status, StatusCode::OK, "{path}: {}", String::from_utf8_lossy(&bytes));
        answers.push(bytes);
    }
    let json_at = |n: usize| serde_json::from_slice::<Value>(&answers[n]).unwrap();
    assert_eq!(json_at(0)["data"][1]["embedding"], json!([1.0, 2.0]));
    assert_eq!(json_at(0)["usage"]["total_tokens"], 6);
    assert_eq!(json_at(1)["results"][0]["index"], 1);
    assert_eq!(json_at(2)["data"][0]["b64_json"], "aGk=");
    assert_eq!(answers[3], b"audio");
    assert_eq!(json_at(4)["billed"]["millicredits"], 5);
    // 6 tokens, one search of documents, one image, 5 characters and one web search.
    assert_eq!(balance(&db, user).await.unwrap().paid, 10_000 - (6 + 7 + 40 + 5 + 5));

    assert_eq!(send(&app, "", "GET", "/v1/models", &Value::Null).await.0, StatusCode::UNAUTHORIZED);
    let (_, bytes) = send(&app, &token, "GET", "/v1/models", &Value::Null).await;
    let models: Value = serde_json::from_slice(&bytes).unwrap();
    for kind in ["embedding", "rerank", "image", "speech", "search"] {
        assert!(models["data"].as_array().unwrap().iter().any(|m| m["kind"] == kind), "{kind}");
    }
    assert!(!String::from_utf8_lossy(&bytes).contains("ranker"), "the provider's names stay private");
}

#[tokio::test]
async fn strangers_empty_wallets_and_failures_cost_nothing() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let base = upstream().await;
    let (served, auth) = gateway(&db, &base, &ROUTES, prices(), true);
    let app = router(served);
    let (user, token) = sign_in(&db).await;
    fund(&db, user, 10_000).await;

    for (method, path, body) in requests() {
        for credential in ["", "not-a-token", "tara_wrong"] {
            assert_eq!(
                send(&app, credential, method, path, &body).await.0,
                StatusCode::UNAUTHORIZED,
                "{path} {credential}"
            );
        }
    }
    let (status, _) = send(&app, &token, "POST", "/v1/images", &json!({"model": "refused", "prompt": "x"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = send(&app, &token, "POST", "/v1/images", &json!({"model": "embed", "prompt": "x"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "an embedding model makes no images");
    let (status, _) = send(&app, &token, "POST", "/v1/embeddings", &json!({"model": "nope", "input": "x"})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(balance(&db, user).await.unwrap().paid, 10_000);

    // An account with no credit is refused before anything is held.
    let (empty, _) = sign_in(&db).await;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(empty).execute(&db).await.unwrap();
    let key = add_key(&auth, empty, "ci", "gateway").await.unwrap();
    for (method, path, body) in requests() {
        assert_eq!(send(&app, &key.key, method, path, &body).await.0, StatusCode::PAYMENT_REQUIRED, "{path}");
    }

    // Without keys nothing is offered, and speech and search say so before holding any credit.
    let bare = router(gateway(&db, &base, &ROUTES, prices(), false).0);
    for (method, path, body) in requests().into_iter().skip(3) {
        assert_eq!(send(&bare, &token, method, path, &body).await.0, StatusCode::SERVICE_UNAVAILABLE, "{path}");
    }
    let (_, bytes) = send(&bare, &token, "GET", "/v1/models", &Value::Null).await;
    assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap()["data"], json!([]));
}

#[tokio::test]
async fn the_database_decides_what_is_routed_and_what_it_costs() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let base = upstream().await;
    let alias = format!("paint-{}", Uuid::new_v4().simple());
    let routes = [("bedrock", alias.as_str(), "painter", "image")];
    let prices = json!({ alias.clone(): {"request_millicredits": 40} });
    let (served, _) = gateway(&db, &base, &routes, prices, true);
    served.sync_routes().await.unwrap();
    let app = router(served.clone());
    let (user, token) = sign_in(&db).await;
    fund(&db, user, 10_000).await;
    let body = json!({"model": alias, "prompt": "a hill"});

    sqlx::query("UPDATE core.model_price SET request_units = 90 WHERE alias = $1")
        .bind(&alias)
        .execute(&db)
        .await
        .unwrap();
    // Seeding again leaves the changed price alone.
    served.sync_routes().await.unwrap();
    assert_eq!(send(&app, &token, "POST", "/v1/images", &body).await.0, StatusCode::OK);
    assert_eq!(balance(&db, user).await.unwrap().paid, 10_000 - 90);

    sqlx::query("UPDATE core.model_route SET enabled = false WHERE alias = $1")
        .bind(&alias)
        .execute(&db)
        .await
        .unwrap();
    served.reload_routes().await.unwrap();
    assert_eq!(send(&app, &token, "POST", "/v1/images", &body).await.0, StatusCode::NOT_FOUND);
}
