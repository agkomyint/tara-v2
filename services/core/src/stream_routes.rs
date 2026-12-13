//! What the Live screen needs besides its actions: the passes to publish and to watch, and the replay link. These are
//! keys (to a room, to one file), so they are routes for screens and never an action a model could call. Signed in, or
//! a key that names `orbits.apps.live` (a paid app); a stream the caller may not see is a 404.
use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde_json::Value;
use tara_auth::Auth;
use tara_db::Result;
use tara_streams::{Pass, Streams};
use uuid::Uuid;

#[derive(Clone)]
struct Live {
    auth: Auth,
    streams: Streams,
}

pub fn router(auth: Auth, streams: Streams) -> Router {
    Router::new()
        .route("/v1/live/{id}/publish", post(publish))
        .route("/v1/live/{id}/watch", post(watch))
        .route("/v1/live/{id}/replay", get(replay))
        .with_state(Live { auth, streams })
}

async fn caller(live: &Live, headers: &HeaderMap) -> Result<Uuid> {
    let scope = format!("{}live", tara_auth::APPS_SCOPE_PREFIX);
    Ok(live.auth.gateway_paid(headers, &scope).await?.id)
}

async fn publish(State(live): State<Live>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Pass>> {
    let user = caller(&live, &headers).await?;
    Ok(Json(live.streams.publish(user, id).await?))
}

async fn watch(State(live): State<Live>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Pass>> {
    let user = caller(&live, &headers).await?;
    Ok(Json(live.streams.watch(user, id).await?))
}

async fn replay(State(live): State<Live>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = caller(&live, &headers).await?;
    Ok(Json(live.streams.replay(user, id).await?))
}
