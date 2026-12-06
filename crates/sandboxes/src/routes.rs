//! `/v1/sandboxes`: for signed-in people and for programs with an API key. Each sees only its own account's.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, header},
    response::IntoResponse,
    routing::{get, post},
};
use bytes::Bytes;
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, StatusCode};
use uuid::Uuid;

use crate::{CPU_COUNT, DEFAULT_SECONDS, MAX_COMMAND_SECONDS, MAX_FILE, MAX_SECONDS, MEMORY_MB, MIN_SECONDS, Output, Sandbox, Sandboxes, rate};

pub fn router(sandboxes: Sandboxes) -> Router {
    Router::new()
        .route("/v1/sandboxes/info", get(info))
        .route("/v1/sandboxes", get(list).post(start))
        .route("/v1/sandboxes/{id}", get(one).delete(stop))
        .route("/v1/sandboxes/{id}/exec", post(exec))
        .route("/v1/sandboxes/{id}/ports/{port}", get(preview))
        .layer(DefaultBodyLimit::max(128 * 1024))
        .merge(
            Router::new()
                .route("/v1/sandboxes/{id}/files", get(read_file).put(write_file))
                .layer(DefaultBodyLimit::max(MAX_FILE + 1024)),
        )
        .with_state(sandboxes)
}

async fn info(State(app): State<Sandboxes>, headers: HeaderMap) -> Result<Json<Value>> {
    app.auth.caller(&headers).await?;
    Ok(Json(json!({
        "available": app.available(),
        "cpu_count": CPU_COUNT,
        "memory_mb": MEMORY_MB,
        "rate": rate(),
        "min_seconds": MIN_SECONDS,
        "default_seconds": DEFAULT_SECONDS,
        "max_seconds": MAX_SECONDS,
        "max_command_seconds": MAX_COMMAND_SECONDS,
        "max_per_account": app.config.max_per_account,
        "sizes": app.sizes(),
    })))
}

async fn list(State(app): State<Sandboxes>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = app.auth.caller(&headers).await?;
    Ok(Json(json!({ "sandboxes": app.list(user.id).await? })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    timeout_seconds: Option<i64>,
    /// small (the default), medium or large, where offered.
    size: Option<String>,
}

async fn start(State(app): State<Sandboxes>, headers: HeaderMap, Json(input): Json<Start>) -> Result<(StatusCode, Json<Sandbox>)> {
    let user = app.auth.caller(&headers).await?;
    Ok((
        StatusCode::CREATED,
        Json(app.start(user.id, user.via.into(), input.timeout_seconds, input.size.as_deref()).await?),
    ))
}

async fn one(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Sandbox>> {
    let user = app.auth.caller(&headers).await?;
    Ok(Json(app.get(user.id, id).await?))
}

async fn stop(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Sandbox>> {
    let user = app.auth.caller(&headers).await?;
    Ok(Json(app.stop(user.id, id).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Exec {
    command: String,
    cwd: Option<String>,
    timeout_seconds: Option<u64>,
}

async fn exec(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Exec>) -> Result<Json<Output>> {
    let user = app.auth.caller(&headers).await?;
    Ok(Json(app.run(user.id, id, &input.command, input.cwd.as_deref(), input.timeout_seconds).await?))
}

#[derive(Deserialize)]
struct File {
    path: String,
}

async fn read_file(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>, Query(file): Query<File>) -> Result<impl IntoResponse> {
    let user = app.auth.caller(&headers).await?;
    let body = app.read_file(user.id, id, &file.path).await?;
    // Whatever the file is, a browser saves it and never runs it on Tara's own address.
    let headers = [
        (header::CONTENT_TYPE, "application/octet-stream"),
        (header::CONTENT_DISPOSITION, "attachment"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
    ];
    Ok((headers, body))
}

async fn write_file(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>, Query(file): Query<File>, body: Bytes) -> Result<Json<Value>> {
    let user = app.auth.caller(&headers).await?;
    Ok(Json(json!({ "path": app.write_file(user.id, id, &file.path, body).await? })))
}

async fn preview(State(app): State<Sandboxes>, headers: HeaderMap, Path((id, port)): Path<(Uuid, u16)>) -> Result<Json<Value>> {
    let user = app.auth.caller(&headers).await?;
    Ok(Json(json!({ "url": app.preview(user.id, id, port).await? })))
}
