//! `/v1/sandboxes`: for signed-in people and for programs with an API key. Each sees only its own account's.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, header},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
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
        .route("/v1/sandboxes/{id}/terminal", get(terminal))
        .route("/v1/sandboxes/{id}/terminal/input", post(terminal_input))
        .route("/v1/sandboxes/{id}/terminal/size", post(terminal_size))
        .layer(DefaultBodyLimit::max(128 * 1024))
        .merge(
            Router::new()
                .route("/v1/sandboxes/{id}/files", get(read_file).put(write_file))
                .layer(DefaultBodyLimit::max(MAX_FILE + 1024)),
        )
        .with_state(sandboxes)
}

async fn info(State(app): State<Sandboxes>, headers: HeaderMap) -> Result<Json<Value>> {
    app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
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
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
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
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    Ok((
        StatusCode::CREATED,
        Json(app.start(user.id, user.via.into(), input.timeout_seconds, input.size.as_deref()).await?),
    ))
}

async fn one(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Sandbox>> {
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    Ok(Json(app.get(user.id, id).await?))
}

async fn stop(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Sandbox>> {
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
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
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    Ok(Json(app.run(user.id, id, &input.command, input.cwd.as_deref(), input.timeout_seconds).await?))
}

#[derive(Deserialize)]
struct File {
    path: String,
}

async fn read_file(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>, Query(file): Query<File>) -> Result<impl IntoResponse> {
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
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
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    Ok(Json(json!({ "path": app.write_file(user.id, id, &file.path, body).await? })))
}

async fn preview(State(app): State<Sandboxes>, headers: HeaderMap, Path((id, port)): Path<(Uuid, u16)>) -> Result<Json<Value>> {
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    Ok(Json(json!({ "url": app.preview(user.id, id, port).await? })))
}

#[derive(Deserialize)]
struct Open {
    pid: Option<u32>,
    cols: Option<u16>,
    rows: Option<u16>,
}

/// A terminal as a stream of events: `pid`, then `data` (base64) as the shell prints, then `exit`. Typing goes to
/// `/terminal/input`. A screen that reloads asks again with the pid and joins the same shell. What is typed or
/// printed is passed along and never kept or logged.
async fn terminal(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>, Query(open): Query<Open>) -> Result<impl IntoResponse> {
    use base64::Engine;
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    let response = app.terminal(user.id, id, open.pid, open.cols.unwrap_or(80), open.rows.unwrap_or(24)).await?;
    let state = (response.bytes_stream(), crate::e2b::Framer::default(), std::collections::VecDeque::new());
    let events = futures_util::stream::unfold(state, |(mut body, mut framer, mut queue)| async move {
        use crate::e2b::Term;
        use futures_util::StreamExt;
        loop {
            if let Some(next) = queue.pop_front() {
                let event = match next {
                    Term::Pid(pid) => Event::default().event("pid").data(pid.to_string()),
                    Term::Data(bytes) => Event::default().event("data").data(base64::engine::general_purpose::STANDARD.encode(bytes)),
                    Term::Exit(code) => Event::default().event("exit").data(code.to_string()),
                    Term::Error(message) => Event::default().event("fail").data(message),
                };
                return Some((Ok::<_, std::convert::Infallible>(event), (body, framer, queue)));
            }
            match body.next().await {
                Some(Ok(chunk)) => queue.extend(framer.push(&chunk)),
                _ => return None,
            }
        }
    });
    Ok(Sse::new(events).keep_alive(KeepAlive::default()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Typed {
    pid: u32,
    /// Base64 of what was typed.
    data: String,
}

async fn terminal_input(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Typed>) -> Result<Json<Value>> {
    use base64::Engine;
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(input.data)
        .map_err(|_| tara_db::bad("data must be base64"))?;
    app.type_into(user.id, id, input.pid, &bytes).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Size {
    pid: u32,
    cols: u16,
    rows: u16,
}

async fn terminal_size(State(app): State<Sandboxes>, headers: HeaderMap, Path(id): Path<Uuid>, Json(size): Json<Size>) -> Result<Json<Value>> {
    let user = app.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_SANDBOXES).await?;
    app.fit_terminal(user.id, id, size.pid, size.cols, size.rows).await?;
    Ok(Json(json!({ "ok": true })))
}
