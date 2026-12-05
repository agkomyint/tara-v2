//! A signed-in person's chats. Every route takes a session (never an API key) and answers 404 for anything
//! that belongs to someone else.
use std::{collections::VecDeque, convert::Infallible, time::Duration};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, HeaderName, StatusCode, header::CACHE_CONTROL},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use futures_util::stream;
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, bad};
use tokio::{sync::watch, time::Instant};
use uuid::Uuid;

use crate::{Chat, store};

/// A watcher reconnects after this, which also checks their session again.
const STREAM_FOR: Duration = Duration::from_secs(600);
const CHECK_EVERY: Duration = Duration::from_secs(2);

pub fn router(chat: Chat) -> Router {
    Router::new()
        .route("/v1/chats", get(list))
        .route("/v1/chats/{id}", get(read).patch(rename).delete(archive))
        .route("/v1/chats/{id}/turns", post(send))
        .route("/v1/chats/{id}/orbit", get(orbit).put(save_orbit))
        .route("/v1/turns/{id}/events", get(events))
        .route("/v1/turns/{id}/stop", post(stop))
        .route("/v1/turns/{id}/calls/{call}", post(reply))
        // Chat messages may carry images as data URIs, like the gateway itself accepts.
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .with_state(chat)
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
}

async fn list(State(chat): State<Chat>, headers: HeaderMap, Query(search): Query<Search>) -> Result<Json<Value>> {
    let user = chat.auth.session(&headers).await?;
    Ok(Json(json!({ "chats": store::list(&chat.db, user.id, &search.q).await? })))
}

async fn read(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = chat.auth.session(&headers).await?;
    Ok(Json(store::read(&chat.db, user.id, id).await?))
}

#[derive(Deserialize)]
struct Rename {
    title: String,
}

async fn rename(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Rename>) -> Result<StatusCode> {
    let user = chat.auth.session(&headers).await?;
    store::rename(&chat.db, user.id, id, &input.title).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn archive(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = chat.auth.session(&headers).await?;
    store::archive(&chat.db, user.id, id).await?;
    tracing::info!(chat = %id, account = %user.id, "chat archived");
    Ok(StatusCode::NO_CONTENT)
}

async fn orbit(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = chat.auth.session(&headers).await?;
    Ok(Json(json!({ "orbit": store::orbit(&chat.db, user.id, id).await? })))
}

async fn save_orbit(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Json(view): Json<Value>) -> Result<StatusCode> {
    let user = chat.auth.session(&headers).await?;
    store::save_orbit(&chat.db, user.id, id, &view).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct NewMessage {
    /// Chosen by the sender, so sending again after a lost answer adds nothing.
    id: Uuid,
    text: String,
    model: String,
    /// The app can show a question or an approval and send the answer back.
    #[serde(default)]
    ask: bool,
    /// Images stored under the sender's own upload prefix, with data URIs the model reads.
    #[serde(default)]
    images: Vec<ImagePart>,
}

/// One attached image: where it is stored, and what the model is shown.
#[derive(Deserialize)]
struct ImagePart {
    key: String,
    url: String,
}

/// Saves the message and answers at once. The reply is made whether or not the sender stays.
async fn send(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<NewMessage>) -> Result<(StatusCode, Json<Value>)> {
    let user = chat.auth.session(&headers).await?;
    if !chat.gateway.models().iter().any(|model| model["id"] == input.model.as_str()) {
        return Err(bad("No such model"));
    }
    let sent = store::Sent {
        model: &input.model,
        text: &input.text,
        can_ask: input.ask,
        images: &input
            .images
            .iter()
            .map(|image| store::Image {
                key: &image.key,
                url: &image.url,
            })
            .collect::<Vec<_>>(),
    };
    store::send(&chat.db, user.id, id, input.id, &sent).await?;
    chat.wake.notify_one();
    tracing::info!(turn = %input.id, account = %user.id, "message queued");
    Ok((StatusCode::ACCEPTED, Json(json!({ "turn": input.id }))))
}

async fn stop(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = chat.auth.session(&headers).await?;
    store::stop(&chat.db, user.id, id).await?;
    tracing::info!(turn = %id, account = %user.id, "stop asked");
    Ok(StatusCode::NO_CONTENT)
}

/// The person's answer to a question or an approval.
async fn reply(State(chat): State<Chat>, headers: HeaderMap, Path((turn, call)): Path<(Uuid, String)>, Json(input): Json<store::Reply>) -> Result<StatusCode> {
    let user = chat.auth.session(&headers).await?;
    let kind = store::answer(&chat.db, user.id, turn, &call, &input).await?;
    chat.wake.notify_one();
    tracing::info!(turn = %turn, account = %user.id, kind = %kind, allow = input.allow, "answered");
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct After {
    /// The last event id already seen.
    after: Option<String>,
}

fn cursor(value: &str) -> bool {
    !value.is_empty() && value.len() <= 48 && value.bytes().all(|b| b.is_ascii_digit() || b == b'-')
}

struct Watch {
    chat: Chat,
    account: Uuid,
    turn: Uuid,
    after: String,
    ready: VecDeque<(String, String)>,
    checked: Instant,
    until: Instant,
    stopping: watch::Receiver<bool>,
    done: bool,
}

/// The reply as it is made: `text`, `tool`, `agents`, `step` (drop unsaved text), `saved` (read the chat again),
/// `asks` (the person is asked something) and `end`. A subagent has its own events under its own id.
async fn events(State(chat): State<Chat>, headers: HeaderMap, Path(turn): Path<Uuid>, Query(query): Query<After>) -> Result<impl IntoResponse> {
    let user = chat.auth.session(&headers).await?;
    store::status(&chat.db, user.id, turn).await?;
    let after = query.after.unwrap_or_else(|| "0".into());
    if !cursor(&after) {
        return Err(Error(StatusCode::BAD_REQUEST, "Not an event id".into()));
    }
    let watch = Watch {
        stopping: chat.stopping.subscribe(),
        chat,
        account: user.id,
        turn,
        after,
        ready: VecDeque::new(),
        // Look at once: a turn that ended long ago has nothing in Redis.
        checked: Instant::now() - CHECK_EVERY,
        until: Instant::now() + STREAM_FOR,
        done: false,
    };
    let stream = Sse::new(stream::unfold(watch, next)).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)));
    // `no-transform` stops proxies (the Next.js rewrite among them) holding pieces back to compress them.
    Ok((
        [(CACHE_CONTROL, "no-cache, no-transform"), (HeaderName::from_static("x-accel-buffering"), "no")],
        stream,
    ))
}

async fn next(mut w: Watch) -> Option<(std::result::Result<Event, Infallible>, Watch)> {
    let mut idle = Duration::from_millis(80);
    loop {
        if let Some((id, data)) = w.ready.pop_front() {
            w.done = data.contains("\"type\":\"end\"") && serde_json::from_str::<Value>(&data).is_ok_and(|e| e["type"] == "end");
            w.after = id.clone();
            return Some((Ok(Event::default().id(id).data(data)), w));
        }
        if w.done || *w.stopping.borrow() || Instant::now() >= w.until {
            return None;
        }
        match w.chat.live.read(w.turn, &w.after).await {
            Ok(events) if !events.is_empty() => {
                w.ready.extend(events);
                continue;
            }
            Ok(_) => {}
            Err(error) => tracing::warn!(%error, turn = %w.turn, "could not read reply pieces"),
        }
        // The `end` event can be missing (expired, or Redis was away), so the record is checked too.
        if w.checked.elapsed() >= CHECK_EVERY {
            w.checked = Instant::now();
            let (status, error) = store::status(&w.chat.db, w.account, w.turn).await.ok()?;
            if !matches!(status.as_str(), "queued" | "running" | "waiting") {
                w.done = true;
                let data = json!({"type": "end", "status": status, "error": error}).to_string();
                return Some((Ok(Event::default().data(data)), w));
            }
        }
        tokio::time::sleep(idle).await;
        idle = (idle * 2).min(Duration::from_millis(500));
    }
}
