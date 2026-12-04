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
        .with_state(account)
}

async fn wallet(State(a): State<Account>, headers: HeaderMap) -> Result<Json<tara_wallet::Balance>> {
    let user = a.auth.session(&headers).await?;
    Ok(Json(tara_wallet::balance(&a.db, user.id).await?))
}

async fn keys(State(a): State<Account>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = a.auth.session(&headers).await?;
    Ok(Json(json!({ "keys": tara_auth::list_keys(&a.auth, user.id).await? })))
}

#[derive(Deserialize)]
struct NewKey {
    name: String,
}

async fn add_key(State(a): State<Account>, headers: HeaderMap, Json(input): Json<NewKey>) -> Result<(StatusCode, Json<tara_auth::NewApiKey>)> {
    let user = a.auth.session(&headers).await?;
    Ok((StatusCode::CREATED, Json(tara_auth::add_key(&a.auth, user.id, &input.name).await?)))
}

async fn revoke_key(State(a): State<Account>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = a.auth.session(&headers).await?;
    tara_auth::revoke_key(&a.auth, user.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
