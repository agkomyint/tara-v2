//! A signed-in person's own things (balance and API keys), and the admin's view of the gateway.
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::Auth;
use tara_db::Result;
use uuid::Uuid;

#[derive(Clone)]
pub struct Account {
    pub db: PgPool,
    pub auth: Auth,
}

pub fn router(account: Account) -> Router {
    Router::new()
        .route("/v1/wallet", get(wallet))
        .route("/v1/keys", get(keys).post(add_key))
        .route("/v1/keys/{id}", delete(revoke_key))
        .route("/v1/gateway/keys", get(keys).post(add_gateway_key))
        .route("/v1/taraspace/keys", get(keys).post(add_taraspace_key))
        .with_state(account)
}

async fn wallet(State(a): State<Account>, headers: HeaderMap) -> Result<Json<tara_wallet::Balance>> {
    let user = a.auth.control_caller(&headers).await?;
    Ok(Json(tara_wallet::balance(&a.db, user.id).await?))
}

async fn keys(State(a): State<Account>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = a.auth.control_caller(&headers).await?;
    Ok(Json(json!({ "keys": tara_auth::list_keys(&a.auth, user.id).await? })))
}

#[derive(Deserialize)]
struct NewKey {
    name: String,
    /// `gateway` or `taraspace`. Old `models`/`platform` accepted. Missing means `gateway` (data-plane default).
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    scopes: Vec<String>,
    #[serde(default)]
    expires_at: Option<String>,
}

async fn add_key(State(a): State<Account>, headers: HeaderMap, Json(input): Json<NewKey>) -> Result<(StatusCode, Json<tara_auth::NewApiKey>)> {
    let user = a.auth.control_caller(&headers).await?;
    let kind = input.kind.as_deref().unwrap_or("gateway");
    Ok((StatusCode::CREATED, Json(tara_auth::add_scoped_key(&a.auth, user.id, &input.name, kind, &input.scopes, input.expires_at, None).await?)))
}

async fn add_gateway_key(State(a): State<Account>, headers: HeaderMap, Json(input): Json<NewKey>) -> Result<(StatusCode, Json<tara_auth::NewApiKey>)> {
    let user = a.auth.control_caller(&headers).await?;
    Ok((StatusCode::CREATED, Json(tara_auth::add_scoped_key(&a.auth, user.id, &input.name, "gateway", &input.scopes, input.expires_at, None).await?)))
}

async fn add_taraspace_key(State(a): State<Account>, headers: HeaderMap, Json(input): Json<NewKey>) -> Result<(StatusCode, Json<tara_auth::NewApiKey>)> {
    let user = a.auth.control_caller(&headers).await?;
    Ok((StatusCode::CREATED, Json(tara_auth::add_scoped_key(&a.auth, user.id, &input.name, "taraspace", &[], input.expires_at, None).await?)))
}

async fn revoke_key(State(a): State<Account>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = a.auth.control_caller(&headers).await?;
    tara_auth::revoke_key(&a.auth, user.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
