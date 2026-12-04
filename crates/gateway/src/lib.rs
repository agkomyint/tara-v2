//! The model gateway: one OpenAI-compatible endpoint in front of every provider, billed through the wallet.
#![forbid(unsafe_code)]

mod bedrock;
mod chat;
mod config;
mod health;
mod record;
mod request;
mod route;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::HeaderMap,
    response::Response,
    routing::{get, post},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::Auth;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use chat::REQUEST_ID;
pub use config::{Provider, RoutingConfig, build_providers, parse_routing};

/// A billed chat request from inside the core: the same holds, charges and logs as `/v1/chat/completions`. The
/// caller limits how many it runs for one account.
pub async fn chat(gateway: Arc<Gateway>, user: tara_auth::User, body: Value) -> Result<Response> {
    chat::complete(gateway, user, body, false).await
}

/// Long histories and a few images fit well under this.
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Chat requests one account may have running at once. Spend is bounded by the balance; this keeps one account
/// from using up the shared provider rate limits.
const MAX_INFLIGHT_PER_ACCOUNT: usize = 8;

pub struct Gateway {
    db: PgPool,
    auth: Auth,
    client: reqwest::Client,
    config: RoutingConfig,
    providers: HashMap<String, Provider>,
    health: health::Health,
    inflight: Arc<Mutex<HashMap<Uuid, usize>>>,
}

/// One running request of an account; dropping it frees the place.
struct Slot {
    inflight: Arc<Mutex<HashMap<Uuid, usize>>>,
    account: Uuid,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut inflight = self.inflight.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(count) = inflight.get_mut(&self.account) {
            *count -= 1;
            if *count == 0 {
                inflight.remove(&self.account);
            }
        }
    }
}

impl Gateway {
    pub fn new(db: PgPool, auth: Auth, client: reqwest::Client, config: RoutingConfig, providers: HashMap<String, Provider>) -> Self {
        Self {
            db,
            auth,
            client,
            config,
            providers,
            health: Default::default(),
            inflight: Default::default(),
        }
    }

    /// A provider that has a key.
    fn provider(&self, id: &str) -> Option<&Provider> {
        self.providers.get(id).filter(|provider| !provider.key.is_empty())
    }

    fn routes_for(&self, model: &str) -> Vec<&config::Route> {
        self.config
            .routes
            .iter()
            .filter(|r| r.enabled && r.kind == "chat" && r.alias == model)
            .collect()
    }

    fn rates(&self, model: &str) -> Option<(i64, i64)> {
        self.config.prices.get(model)?.rates()
    }

    fn slot(&self, account: Uuid) -> Result<Slot> {
        let mut inflight = self.inflight.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let count = inflight.entry(account).or_insert(0);
        if *count >= MAX_INFLIGHT_PER_ACCOUNT {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many requests in progress; wait for one to finish".into(),
            ));
        }
        *count += 1;
        Ok(Slot {
            inflight: self.inflight.clone(),
            account,
        })
    }

    /// The chat models that can be used right now: priced, and with a provider that has a key.
    pub fn models(&self) -> Vec<Value> {
        let mut seen = Vec::<&str>::new();
        let mut models = Vec::new();
        for route in &self.config.routes {
            let alias = route.alias.as_str();
            let usable = route.enabled && route.kind == "chat" && self.provider(&route.provider).is_some();
            if usable && self.rates(alias).is_some() && !seen.contains(&alias) {
                seen.push(alias);
                models.push(json!({"id": alias, "object": "model", "created": 0, "owned_by": config::maker(&route.upstream_model)}));
            }
        }
        models
    }
}

async fn list_models(State(gateway): State<Arc<Gateway>>, headers: HeaderMap) -> Result<Json<Value>> {
    gateway.auth.caller(&headers).await?;
    Ok(Json(json!({"object": "list", "data": gateway.models()})))
}

async fn chat_completions(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Bytes) -> Result<Response> {
    let user = gateway.auth.caller(&headers).await?;
    let body: Value = serde_json::from_slice(&body).map_err(|_| bad("The body must be JSON"))?;
    chat::complete(gateway, user, body, true).await
}

pub fn router(gateway: Arc<Gateway>) -> Router {
    Router::new()
        .route("/v1/models", get(list_models))
        .route("/v1/chat/completions", post(chat_completions))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(gateway)
}
