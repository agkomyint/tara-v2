//! Orbit's app contract through its real routes: who may call, the person's yes, and what comes back.
use std::sync::Arc;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_cloud::{Config, Servers};
use tara_core::{App, apps, observe::Observer, tools::Registry};
use tara_messages::Messages;
use tara_people::People;
use tara_realtime::Realtime;
use tara_spaces::{Spaces, Storage};
use tokio::sync::Semaphore;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

fn app_on(db: PgPool) -> Router {
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let spaces = Spaces::new(db.clone(), auth.clone(), Storage::Off, b"file addresses");
    // No keys, so no server can be bought here.
    let servers = Servers::new(db.clone(), reqwest::Client::new(), Config::read(|_| None));
    let app = Arc::new(App {
        registry: Registry::new(Vec::new()).unwrap(),
        api_key: "development-key-123".into(),
        observer: Observer::default(),
        slots: Semaphore::new(4),
    });
    let calendar = tara_calendar::Calendar::new(db.clone());
    let reviews = tara_reviews::Reviews::new(db.clone());
    let gather = tara_gather::Gather::new(db.clone());
    let leaderboard = tara_leaderboard::Leaderboard::new(db.clone());
    let notes = tara_notes::Notes::new(db.clone());
    let (people, messages) = (People::new(db.clone()), Messages::new(db.clone()));
    let client = reqwest::Client::new();
    let routing = tara_gateway::parse_routing(r#"{"routes":[]}"#).unwrap();
    let gateway = Arc::new(tara_gateway::Gateway::new(
        db.clone(),
        auth.clone(),
        client.clone(),
        routing,
        Default::default(),
    ));
    let connectors = tara_connectors::Connectors::new(db.clone(), auth.clone(), |_| None);
    apps::router(
        app,
        auth.clone(),
        apps::Services {
            spaces,
            servers,
            people,
            messages,
            calendar,
            reviews,
            gather,
            leaderboard,
            notes,
            // Off: no keys, so none of these reach an outside service here.
            code: tara_code::Code::new(
                db.clone(),
                tara_sandboxes::Sandboxes::new(db.clone(), auth.clone(), client.clone(), tara_sandboxes::Config::read(|_| None)),
                Storage::Off,
                connectors.clone(),
            ),
            connectors,
            secrets: tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None),
            markets: tara_markets::Markets::new(
                db.clone(),
                client.clone(),
                tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None),
                |_| None,
            ),
            projects: tara_projects::Projects::without_looking(db.clone()),
            platform: tara_platform::Platform::new(db, client, auth.clone(), gateway),
            live: Realtime::off(),
        },
    )
}

async fn call(app: &Router, token: Option<&str>, method: &str, path: &str, headers: &[(&str, &str)], body: Option<Value>) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let body = body.map(|body| body.to_string()).unwrap_or_default();
    let response = app.clone().oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

async fn sign_in(db: &PgPool) -> String {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'Test', $2, true)")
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
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": 4_000_000_000_u64});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap()
}

#[tokio::test]
async fn nobody_and_api_keys_are_refused() {
    // Neither refusal needs the database, so none is connected.
    let app = app_on(PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap());
    for (method, path) in [
        ("GET", "/v1/apps"),
        ("GET", "/v1/apps/spaces"),
        ("POST", "/v1/apps/spaces/list"),
        ("POST", "/v1/apps/servers/list"),
        ("POST", "/v1/apps/servers/create"),
        ("POST", "/v1/apps/servers/delete"),
        ("POST", "/v1/apps/people/find"),
        ("POST", "/v1/apps/messages/list"),
        ("POST", "/v1/apps/messages/read"),
        ("POST", "/v1/apps/messages/send"),
        ("POST", "/v1/apps/leaderboard/read"),
        ("POST", "/v1/apps/leaderboard/name"),
        ("POST", "/v1/apps/notes/write"),
        ("POST", "/v1/apps/notes/read"),
        ("POST", "/v1/apps/gather/start"),
        ("POST", "/v1/apps/gather/meet"),
    ] {
        assert_eq!(call(&app, None, method, path, &[], Some(json!({}))).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(
            call(&app, Some("tara_made-up-key"), method, path, &[], Some(json!({}))).await.0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            call(&app, Some("not-a-token"), method, path, &[], Some(json!({}))).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
}

#[tokio::test]
async fn a_person_acts_through_the_contract() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let (owner, other) = (sign_in(&db).await, sign_in(&db).await);
    let run = |token: &str, action: &str, headers: &'static [(&str, &str)], body: Value| {
        let (app, token, path) = (app.clone(), token.to_owned(), format!("/v1/apps/spaces/{action}"));
        async move { call(&app, Some(&token), "POST", &path, headers, Some(body)).await }
    };

    let (status, list) = call(&app, Some(&owner), "GET", "/v1/apps", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["apps"][0]["app"], "spaces");
    // A summary only: the actions are asked for by app.
    assert_eq!(list["apps"][0]["actions"], Value::Null);
    let (_, none) = call(&app, Some(&owner), "GET", "/v1/apps?q=rockets", &[], None).await;
    assert_eq!(none["apps"], json!([]));
    assert_eq!(call(&app, Some(&owner), "GET", "/v1/apps/paint", &[], None).await.0, StatusCode::NOT_FOUND);
    let (status, spaces) = call(&app, Some(&owner), "GET", "/v1/apps/spaces", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    let actions: Vec<&str> = spaces["actions"].as_array().unwrap().iter().filter_map(|a| a["name"].as_str()).collect();
    // No storage here, so there is no page to write.
    assert_eq!(actions, ["list", "create", "read", "update", "access"]);

    const KEY: &[(&str, &str)] = &[("idempotency-key", "one")];
    let (status, made) = run(&owner, "create", KEY, json!({"name": "Contract wall"})).await;
    assert_eq!(status, StatusCode::OK, "{made}");
    let slug = made["result"]["space"]["slug"].as_str().unwrap().to_owned();
    assert_eq!(made["show"], json!({"app": "spaces", "id": slug}));
    // The same key again makes nothing new.
    let (_, again) = run(&owner, "create", KEY, json!({"name": "Contract wall"})).await;
    assert_eq!(again["result"]["space"]["slug"], made["result"]["space"]["slug"]);

    let (status, read) = run(&owner, "read", &[], json!({"space": slug})).await;
    assert_eq!((status, &read["show"]), (StatusCode::OK, &Value::Null));

    // Opening the door needs the person's yes.
    let open = json!({"space": slug, "door": "public"});
    assert_eq!(run(&owner, "access", &[], open.clone()).await.0, StatusCode::PRECONDITION_REQUIRED);
    assert_eq!(run(&owner, "read", &[], json!({"space": slug})).await.1["result"]["door"], "private");
    let (status, opened) = run(&owner, "access", &[("tara-confirm", "yes")], open).await;
    assert_eq!((status, opened["result"]["door"].as_str()), (StatusCode::OK, Some("public")));

    // Someone else's Space is not theirs to read or change, public or not.
    assert_eq!(run(&other, "read", &[], json!({"space": slug})).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        run(&other, "update", &[], json!({"space": slug, "name": "Mine now"})).await.0,
        StatusCode::NOT_FOUND
    );

    assert_eq!(run(&owner, "demolish", &[], json!({})).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        call(&app, Some(&owner), "POST", "/v1/apps/paint/list", &[], Some(json!({}))).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(run(&owner, "create", &[], json!([1])).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(run(&owner, "read", &[], json!({"space": slug, "extra": 1})).await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn servers_are_an_app_that_asks_before_it_spends() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let owner = sign_in(&db).await;

    let (status, servers) = call(&app, Some(&owner), "GET", "/v1/apps/servers", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    for action in servers["actions"].as_array().unwrap() {
        let reads = ["plans", "list", "firewall"].contains(&action["name"].as_str().unwrap());
        assert_eq!(action["ask_first"], !reads, "{}", action["name"]);
    }

    let (status, plans) = call(&app, Some(&owner), "POST", "/v1/apps/servers/plans", &[], Some(json!({}))).await;
    assert_eq!((status, plans["result"]["available"].as_bool()), (StatusCode::OK, Some(false)));
    assert_eq!(plans["result"]["plans"][0]["priceUsd"], 9.1);
    let buy = json!({"name": "Blog", "plan": "micro", "image": "debian_12", "sshKey": "ssh-ed25519 AAAA", "priceUsd": 9.1});
    let path = "/v1/apps/servers/create";
    assert_eq!(
        call(&app, Some(&owner), "POST", path, &[], Some(buy.clone())).await.0,
        StatusCode::PRECONDITION_REQUIRED
    );
    let yes = &[("tara-confirm", "yes")];
    assert_eq!(call(&app, Some(&owner), "POST", path, yes, Some(buy)).await.0, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn nothing_is_sent_without_the_persons_yes() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let owner = sign_in(&db).await;
    let message = json!({"to": ["someone"], "body": "hi"});
    let path = "/v1/apps/messages/send";
    assert_eq!(
        call(&app, Some(&owner), "POST", path, &[], Some(message.clone())).await.0,
        StatusCode::PRECONDITION_REQUIRED
    );
    let yes = &[("tara-confirm", "yes")];
    assert_eq!(call(&app, Some(&owner), "POST", path, yes, Some(message)).await.0, StatusCode::NOT_FOUND);
    let (status, listed) = call(&app, Some(&owner), "POST", "/v1/apps/messages/list", &[], Some(json!({}))).await;
    assert_eq!((status, &listed["result"]["threads"]), (StatusCode::OK, &json!([])));
}

#[tokio::test]
async fn only_a_signed_in_person_gets_into_a_call_or_the_queue() {
    // The refusals need no database, so none is connected.
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let app = tara_core::meet::router(auth, tara_gather::Gather::new(db));
    for (method, path) in [
        ("POST", "/v1/meet/abc-def-ghj/join"),
        ("GET", "/v1/gather/queue"),
        ("GET", "/v1/gather/room/abc-def-ghj"),
        ("POST", "/v1/gather/room/abc-def-ghj"),
    ] {
        assert_eq!(call(&app, None, method, path, &[], None).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(call(&app, Some("tara_made-up-key"), method, path, &[], None).await.0, StatusCode::FORBIDDEN);
        assert_eq!(call(&app, Some("not-a-token"), method, path, &[], None).await.0, StatusCode::UNAUTHORIZED);
    }
}
