//! The model gateway: one OpenAI-compatible endpoint in front of every provider, billed through the wallet.
#![forbid(unsafe_code)]

mod bedrock;
mod call;
mod chat;
mod config;
mod embed;
mod health;
mod image;
mod record;
mod request;
mod route;
mod search;
mod speech;
mod table;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, RwLock},
};

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Query, State},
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
pub use config::{Api, KINDS, Provider, RoutingConfig, build_providers, parse_routing};
pub use search::search;

/// A billed chat request from inside the core: the same holds, charges and logs as `/v1/chat/completions`. The
/// caller limits how many it runs for one account.
pub async fn chat(gateway: Arc<Gateway>, user: tara_auth::User, body: Value) -> Result<Response> {
    chat::complete(gateway, user, body, false).await
}

/// Images arrive as base64 inside the JSON.
const MAX_IMAGE_BODY_BYTES: usize = 24 * 1024 * 1024;
/// Long histories and a few images fit well under this.
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Chat requests one account may have running at once. Spend is bounded by the balance; this keeps one account
/// from using up the shared provider rate limits.
const MAX_INFLIGHT_PER_ACCOUNT: usize = 8;

pub struct Gateway {
    db: PgPool,
    auth: Auth,
    client: reqwest::Client,
    /// What `config/routes.json` says. It serves only until `sync_routes` has loaded the database.
    file: Arc<table::Table>,
    disabled_providers: Vec<String>,
    table: RwLock<Arc<table::Table>>,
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
        let file = Arc::new(table::Table {
            routes: config.routes,
            prices: config.prices,
        });
        Self {
            db,
            auth,
            client,
            table: RwLock::new(file.clone()),
            file,
            disabled_providers: config.disabled_providers,
            providers,
            health: Default::default(),
            inflight: Default::default(),
        }
    }

    /// Adds what the file has to the database, then serves from the database. Run when the core starts.
    pub async fn sync_routes(&self) -> std::result::Result<(), sqlx::Error> {
        table::seed(&self.db, &self.file).await?;
        self.reload_routes().await
    }

    /// Takes up changes made to the routes and prices since the last load.
    pub async fn reload_routes(&self) -> std::result::Result<(), sqlx::Error> {
        let loaded = Arc::new(table::load(&self.db, &self.disabled_providers).await?);
        *self.table.write().unwrap_or_else(|poisoned| poisoned.into_inner()) = loaded;
        Ok(())
    }

    fn table(&self) -> Arc<table::Table> {
        self.table.read().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    /// The route's provider, when it has a key and can do that kind of work.
    fn provider_for(&self, route: &config::Route) -> Option<&Provider> {
        self.providers
            .get(&route.provider)
            .filter(|provider| !provider.key.is_empty() && provider.api.serves(&route.kind))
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

    /// Everything that can be used right now: priced, and with a provider that has a key.
    pub fn catalog(&self) -> Vec<Value> {
        let table = self.table();
        let mut seen = Vec::<&str>::new();
        let mut models = Vec::new();
        for route in &table.routes {
            let alias = route.alias.as_str();
            if !route.enabled || seen.contains(&alias) {
                continue;
            }
            let Some(provider) = self.provider_for(route) else { continue };
            let Some(price) = table.price(alias) else { continue };
            let Some(pricing) = pricing(&route.kind, price) else { continue };
            seen.push(alias);
            let maker = match provider.api {
                Api::Aws => "Amazon",
                Api::Exa => "Exa",
                Api::Searxng => "Tara",
                _ => config::maker(&route.upstream_model),
            };
            let mut model = json!({"id": alias, "object": "model", "created": 0, "owned_by": maker,
                "kind": route.kind, "pricing": pricing});
            if route.kind == "speech" {
                model["voices"] = json!(speech::voices(&route.upstream_model));
            }
            models.push(model);
        }
        models
    }

    /// The models a chat can name.
    pub fn models(&self) -> Vec<Value> {
        self.catalog().into_iter().filter(|model| model["kind"] == "chat").collect()
    }
}

/// How a model of this kind is priced, or `None` when its price does not fit: it is then not offered.
fn pricing(kind: &str, price: &config::Price) -> Option<Value> {
    match kind {
        "chat" | "embedding" | "speech" => {
            price.rates()?;
            let unit = if kind == "speech" { "characters" } else { "tokens" };
            Some(json!({"per": "million", "unit": unit,
                "input_usd": price.input_usd_per_million, "output_usd": price.output_usd_per_million}))
        }
        _ => {
            let units = price.request_units?;
            let unit = match kind {
                "image" => "image",
                "rerank" => "search of up to 100 documents",
                _ => "search",
            };
            Some(json!({"per": "request", "unit": unit, "usd": format!("{}.{:03}", units / 1000, units % 1000)}))
        }
    }
}

async fn list_models(State(gateway): State<Arc<Gateway>>, headers: HeaderMap) -> Result<Json<Value>> {
    gateway.auth.caller(&headers).await?;
    Ok(Json(json!({"object": "list", "data": gateway.catalog()})))
}

async fn chat_completions(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Bytes) -> Result<Response> {
    let user = gateway.auth.caller(&headers).await?;
    let body: Value = serde_json::from_slice(&body).map_err(|_| bad("The body must be JSON"))?;
    chat::complete(gateway, user, body, true).await
}

/// A JSON body, read only once the caller is known, so a stranger cannot make the core hold a large one.
async fn admit(gateway: &Gateway, headers: &HeaderMap, body: Body, limit: usize) -> Result<(tara_auth::User, Value)> {
    let user = gateway.auth.caller(headers).await?;
    let bytes = axum::body::to_bytes(body, limit)
        .await
        .map_err(|_| Error(StatusCode::PAYLOAD_TOO_LARGE, "The body is too large".into()))?;
    let body = serde_json::from_slice(&bytes).map_err(|_| bad("The body must be JSON"))?;
    Ok((user, body))
}

async fn embeddings(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_BODY_BYTES).await?;
    embed::embeddings(gateway, user, body).await
}

async fn rerank(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_BODY_BYTES).await?;
    embed::rerank(gateway, user, body).await
}

async fn images(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_IMAGE_BODY_BYTES).await?;
    image::images(gateway, user, body).await
}

async fn speak(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_BODY_BYTES).await?;
    speech::speech(gateway, user, body).await
}

async fn web_search(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Result<Json<Value>> {
    let user = gateway.auth.caller(&headers).await?;
    search::search(gateway, user, query).await.map(Json)
}

/// Every route here takes a session or an API key, and every one that does work is billed to that account.
pub fn router(gateway: Arc<Gateway>) -> Router {
    Router::new()
        .route("/v1/models", get(list_models))
        .route("/v1/chat/completions", post(chat_completions))
        .route("/v1/embeddings", post(embeddings))
        .route("/v1/rerank", post(rerank))
        .route("/v1/images", post(images))
        .route("/v1/audio/speech", post(speak))
        .route("/v1/search", get(web_search))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(gateway)
}
