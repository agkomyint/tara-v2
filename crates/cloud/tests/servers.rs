//! Against a stand-in for Lightsail: what a server costs, when money comes back, and who may reach it.
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};

use axum::{Json, Router, http::HeaderMap, http::StatusCode as Http, routing::post};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_cloud::{Config, NewServer, Server, Servers};
use tara_db::StatusCode;
use tara_wallet::FREE_WEEKLY;
use uuid::Uuid;

const KEY: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl me@laptop";
const PRICE: i64 = 9_100;

#[derive(Default)]
struct Aws {
    /// Instance name to its state.
    instances: BTreeMap<String, String>,
    calls: Vec<String>,
    /// What the next create answers instead of making a machine.
    refuse: Option<Http>,
}

type Shared = Arc<Mutex<Aws>>;

async fn lightsail() -> (String, Shared) {
    let aws = Shared::default();
    let state = aws.clone();
    let app = Router::new().route(
        "/",
        post(move |headers: HeaderMap, text: String| {
            let state = state.clone();
            async move {
                // Amazon's content type is not one axum reads as JSON by itself.
                let body: Value = serde_json::from_str(&text).unwrap();
                assert!(headers["authorization"].to_str().unwrap().starts_with("AWS4-HMAC-SHA256 Credential=AKIDTEST/"));
                let action = headers["x-amz-target"].to_str().unwrap().rsplit('.').next().unwrap().to_owned();
                let mut aws = state.lock().unwrap();
                aws.calls.push(action.clone());
                let name = body["instanceName"].as_str().unwrap_or_default().to_owned();
                let gone = || (Http::BAD_REQUEST, Json(json!({"__type": "NotFoundException"})));
                let done = |value: Value| (Http::OK, Json(value));
                match action.as_str() {
                    "CreateInstances" => {
                        if let Some(status) = aws.refuse.take() {
                            return (status, Json(json!({"__type": "ServiceException", "message": "no"})));
                        }
                        // First boot gets the customer's key and no comment from it.
                        let script = body["userData"].as_str().unwrap();
                        assert!(script.contains("ssh-ed25519 AAAA") && !script.contains("me@laptop"));
                        let name = body["instanceNames"][0].as_str().unwrap();
                        assert!(name.starts_with("tara2-test-"), "{name}");
                        aws.instances.insert(name.into(), "running".into());
                        done(json!({}))
                    }
                    "GetInstances" => done(json!({"instances": aws.instances.iter().map(|(name, state)| {
                        json!({"name": name, "state": {"name": state}, "publicIpAddress": "203.0.113.7"})
                    }).collect::<Vec<_>>()})),
                    "StartInstance" | "StopInstance" | "RebootInstance" => match aws.instances.get_mut(&name) {
                        Some(state) => {
                            *state = if action == "StopInstance" { "stopped" } else { "running" }.into();
                            done(json!({}))
                        }
                        None => gone(),
                    },
                    "DeleteInstance" => match aws.instances.remove(&name) {
                        Some(_) => done(json!({})),
                        None => gone(),
                    },
                    "GetInstancePortStates" => done(json!({"portStates": [{"protocol": "tcp", "fromPort": 22, "toPort": 22, "cidrs": ["0.0.0.0/0"]}]})),
                    "PutInstancePublicPorts" => done(json!({})),
                    _ => gone(),
                }
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, aws)
}

/// A database of its own: maintenance looks at every server there is.
async fn setup() -> Option<(PgPool, Servers, Shared)> {
    let db = tara_db::testing::fresh_pool().await?;
    let (url, aws) = lightsail().await;
    let config = Config {
        access_key: Some("AKIDTEST".into()),
        secret_key: Some("secret".into()),
        api_url: url,
        environment: "test".into(),
    };
    Some((db.clone(), Servers::new(db, reqwest::Client::new(), config), aws))
}

async fn account(db: &PgPool, paid: i64) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    if paid > 0 {
        add(db, id, paid).await;
    }
    id
}

async fn add(db: &PgPool, account: Uuid, amount: i64) {
    tara_wallet::grant(db, account, amount, &Uuid::new_v4().to_string(), "test").await.unwrap();
}

async fn paid(db: &PgPool, account: Uuid) -> i64 {
    let balance = tara_wallet::balance(db, account).await.unwrap();
    assert_eq!(balance.free, FREE_WEEKLY, "free credit never pays for a server");
    balance.paid
}

async fn buy(servers: &Servers, account: Uuid, once: &str) -> Result<Server, (StatusCode, String)> {
    let new = NewServer {
        name: "Blog",
        plan: "micro",
        image: "ubuntu_24_04",
        ssh_key: Some(KEY),
        price_usd: 9.10,
    };
    servers.create(account, new, once).await.map_err(|error| (error.0, error.1))
}

/// Moves a server's times into the past.
async fn pass(db: &PgPool, id: Uuid, change: &str) {
    sqlx::query(&format!("UPDATE core.server SET {change} WHERE id = $1"))
        .bind(id)
        .execute(db)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_server_is_paid_once_from_added_credit() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, 0).await;
    assert_eq!(buy(&servers, user, "a").await.unwrap_err().0, StatusCode::PAYMENT_REQUIRED);
    assert!(servers.list(user).await.unwrap().is_empty() && aws.lock().unwrap().calls.is_empty());

    add(&db, user, PRICE).await;
    let wrong = NewServer {
        name: "Blog",
        plan: "micro",
        image: "ubuntu_24_04",
        ssh_key: Some(KEY),
        price_usd: 1.0,
    };
    assert_eq!(servers.create(user, wrong, "w").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    let made = buy(&servers, user, "a").await.unwrap();
    assert_eq!(
        (made.status.as_str(), made.ssh_user.as_str(), paid(&db, user).await),
        ("provisioning", "ubuntu", 0)
    );
    // The same request again buys nothing.
    assert_eq!(buy(&servers, user, "a").await.unwrap().id, made.id);
    let listed = servers.list(user).await.unwrap();
    assert_eq!(
        (listed.len(), listed[0].status.as_str(), listed[0].public_ip.as_deref()),
        (1, "active", Some("203.0.113.7"))
    );
    assert_eq!(aws.lock().unwrap().instances.len(), 1);

    // Someone else's server is not theirs to see or touch.
    let other = account(&db, PRICE).await;
    assert!(servers.list(other).await.unwrap().is_empty());
    for status in [
        servers.get(other, made.id).await.unwrap_err().0,
        servers.power(other, made.id, "stop").await.unwrap_err().0,
        servers.renew(other, made.id, 9.10).await.unwrap_err().0,
        servers.auto_renew(other, made.id, false).await.unwrap_err().0,
        servers.firewall(other, made.id).await.unwrap_err().0,
        servers.set_firewall(other, made.id, &[]).await.unwrap_err().0,
        servers.delete(other, made.id).await.unwrap_err().0,
    ] {
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    assert_eq!(servers.power(user, made.id, "stop").await.unwrap().power.as_deref(), Some("stopping"));
    assert_eq!(servers.firewall(user, made.id).await.unwrap()[0]["fromPort"], 22);
    assert_eq!(servers.renew(user, made.id, 9.10).await.unwrap_err().0, StatusCode::BAD_REQUEST, "not due");
    servers.delete(user, made.id).await.unwrap();
    assert!(servers.list(user).await.unwrap().is_empty() && aws.lock().unwrap().instances.is_empty());
    assert_eq!(paid(&db, user).await, 0, "deleting early returns nothing");
}

#[tokio::test]
async fn a_server_that_is_never_made_is_refunded() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE).await;
    aws.lock().unwrap().refuse = Some(Http::BAD_REQUEST);
    assert_eq!(buy(&servers, user, "a").await.unwrap_err().0, StatusCode::BAD_GATEWAY);
    assert_eq!(paid(&db, user).await, PRICE);
    assert_eq!(servers.list(user).await.unwrap()[0].status, "failed");

    // No clear answer: the money stays until the provider's list says what happened.
    aws.lock().unwrap().refuse = Some(Http::INTERNAL_SERVER_ERROR);
    let made = buy(&servers, user, "b").await.unwrap();
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, made.id).await.unwrap().status.as_str(), paid(&db, user).await),
        ("provisioning", 0)
    );
    pass(&db, made.id, "created_at = now() - interval '16 minutes'").await;
    servers.maintain().await.unwrap();
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, made.id).await.unwrap().status.as_str(), paid(&db, user).await),
        ("failed", PRICE)
    );

    // If it turns up after all, it is deleted: nobody is paying for it.
    let name: String = sqlx::query_scalar("SELECT instance_name FROM core.server WHERE id = $1")
        .bind(made.id)
        .fetch_one(&db)
        .await
        .unwrap();
    aws.lock().unwrap().instances.insert(name, "running".into());
    aws.lock().unwrap().instances.insert("someone-elses".into(), "running".into());
    servers.maintain().await.unwrap();
    assert_eq!(aws.lock().unwrap().instances.keys().collect::<Vec<_>>(), ["someone-elses"]);
}

#[tokio::test]
async fn terms_renew_and_unpaid_servers_stop_then_go() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE * 2).await;
    let made = buy(&servers, user, "a").await.unwrap();
    servers.maintain().await.unwrap();
    let state = || aws.lock().unwrap().instances.values().next().cloned();

    pass(&db, made.id, "expires_at = now()").await;
    // Two copies of the core at once charge one term.
    let (one, two) = tokio::join!(servers.maintain(), servers.maintain());
    one.unwrap();
    two.unwrap();
    servers.maintain().await.unwrap();
    let renewed = servers.get(user, made.id).await.unwrap();
    assert_eq!((renewed.status.as_str(), renewed.terms_paid, paid(&db, user).await), ("active", 2, 0));

    // Out of credit: stopped, with a date for deletion.
    pass(&db, made.id, "expires_at = now()").await;
    servers.maintain().await.unwrap();
    let stopped = servers.get(user, made.id).await.unwrap();
    assert_eq!((stopped.status.as_str(), state().as_deref()), ("suspended", Some("stopped")));
    assert!(stopped.delete_after.is_some());
    assert_eq!(servers.power(user, made.id, "start").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    assert_eq!(servers.renew(user, made.id, 9.10).await.unwrap_err().0, StatusCode::PAYMENT_REQUIRED);

    // Credit arrives within the grace: it comes back by itself.
    add(&db, user, PRICE).await;
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, made.id).await.unwrap().status.as_str(), state().as_deref()),
        ("active", Some("running"))
    );

    // With renewal off it stops even with credit, and is deleted after the grace.
    add(&db, user, PRICE).await;
    servers.auto_renew(user, made.id, false).await.unwrap();
    pass(&db, made.id, "expires_at = now()").await;
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, made.id).await.unwrap().status.as_str(), paid(&db, user).await),
        ("suspended", PRICE)
    );
    pass(&db, made.id, "suspended_at = now() - interval '4 days'").await;
    servers.maintain().await.unwrap();
    assert_eq!(servers.get(user, made.id).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(state(), None);
}

#[tokio::test]
async fn limits_missing_machines_and_no_keys() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE * 5).await;
    let first = buy(&servers, user, "1").await.unwrap();
    buy(&servers, user, "2").await.unwrap();
    buy(&servers, user, "3").await.unwrap();
    assert_eq!(buy(&servers, user, "4").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    servers.maintain().await.unwrap();

    // A machine that vanished at the provider is not charged for again.
    aws.lock().unwrap().instances.clear();
    pass(&db, first.id, "expires_at = now()").await;
    servers.maintain().await.unwrap();
    assert_eq!((servers.get(user, first.id).await.unwrap().terms_paid, paid(&db, user).await), (1, PRICE * 2));

    let off = Servers::new(db.clone(), reqwest::Client::new(), Config::read(|_| None));
    assert_eq!(buy(&off, user, "5").await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(off.delete(user, first.id).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(off.list(user).await.unwrap().len(), 3);
}
