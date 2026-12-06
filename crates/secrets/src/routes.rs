//! The member's own screen: the only way a value goes in or comes out. Signed-in session only; API keys are refused,
//! and someone else's secret is a 404. Request bodies hold values and are never logged.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::Result;
use uuid::Uuid;

use crate::{By, MAX_VALUE, Secrets};

pub fn router(secrets: Secrets) -> Router {
    Router::new()
        .route("/v1/secrets", get(list).post(set))
        .route("/v1/secrets/ssh", post(ssh))
        .route("/v1/secrets/{id}", axum::routing::patch(change))
        .route("/v1/secrets/{id}/reveal", post(reveal))
        .route("/v1/secrets/{id}/history", get(history))
        .layer(DefaultBodyLimit::max(MAX_VALUE * 2))
        .with_state(secrets)
}

#[derive(Deserialize)]
struct Listing {
    #[serde(default)]
    archived: bool,
}

async fn list(State(s): State<Secrets>, headers: HeaderMap, Query(query): Query<Listing>) -> Result<Json<Value>> {
    let user = s.auth.session(&headers).await?;
    Ok(Json(json!({"available": s.available(), "secrets": s.list(user.id, query.archived).await?})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Set {
    name: String,
    kind: String,
    value: String,
    #[serde(default)]
    note: String,
    #[serde(default = "yes")]
    tara_may_use: bool,
}

fn yes() -> bool {
    true
}

async fn set(State(s): State<Secrets>, headers: HeaderMap, Json(input): Json<Set>) -> Result<Json<Value>> {
    let user = s.auth.session(&headers).await?;
    let id = s.set(user.id, &input.name, &input.kind, &input.value, &input.note, input.tara_may_use).await?;
    Ok(Json(json!({"id": id})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ssh {
    name: String,
    #[serde(default)]
    note: String,
}

async fn ssh(State(s): State<Secrets>, headers: HeaderMap, Json(input): Json<Ssh>) -> Result<Json<Value>> {
    let user = s.auth.session(&headers).await?;
    let (id, public) = s.generate_ssh(user.id, &input.name, &input.note, By::Person).await?;
    Ok(Json(json!({"id": id, "publicKey": public})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    note: Option<String>,
    tara_may_use: Option<bool>,
    archived: Option<bool>,
}

async fn change(State(s): State<Secrets>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Change>) -> Result<Json<Value>> {
    let user = s.auth.session(&headers).await?;
    s.change(user.id, id, input.note.as_deref(), input.tara_may_use, input.archived, By::Person)
        .await?;
    Ok(Json(json!({"id": id})))
}

async fn reveal(State(s): State<Secrets>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = s.auth.session(&headers).await?;
    Ok(Json(json!({"value": s.reveal(user.id, id).await?})))
}

async fn history(State(s): State<Secrets>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = s.auth.session(&headers).await?;
    Ok(Json(json!({"events": s.history(user.id, id).await?})))
}
