//! What Gather's screen needs besides its actions: the pass into a call, the check-in of someone waiting (every few
//! seconds, so kept out of the actions' records), what a call is for, and holding a drop-in seat. Sessions,
//! Taraspace or Gateway keys via Gateway auth.
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::Value;
use tara_auth::Auth;
use tara_db::Result;
use tara_gather::{Gather, Pass};

#[derive(Clone)]
struct Meet {
    auth: Auth,
    gather: Gather,
}

pub fn router(auth: Auth, gather: Gather) -> Router {
    Router::new()
        .route("/v1/meet/{code}/join", post(join))
        .route("/v1/gather/queue", get(queue))
        .route("/v1/gather/room/{code}", get(room).post(seat))
        .with_state(Meet { auth, gather })
}

async fn join(State(meet): State<Meet>, headers: HeaderMap, Path(code): Path<String>) -> Result<Json<Pass>> {
    let user = meet.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_JOIN)).await?;
    Ok(Json(meet.gather.join(user.id, &code).await?))
}

async fn queue(State(meet): State<Meet>, headers: HeaderMap) -> Result<Json<tara_gather::State>> {
    let user = meet.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_QUEUE)).await?;
    Ok(Json(meet.gather.state(user.id).await?))
}

/// `null` unless the call belongs to a Gather meeting this person is part of.
async fn room(State(meet): State<Meet>, headers: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>> {
    let user = meet.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_MEETINGS)).await?;
    Ok(Json(meet.gather.room(user.id, &code).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Seat {
    left: bool,
}

/// The body is read after the caller is known, so a stranger is refused without learning what it should hold.
async fn seat(State(meet): State<Meet>, headers: HeaderMap, Path(code): Path<String>, body: axum::body::Bytes) -> Result<StatusCode> {
    let user = meet.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_MEETINGS)).await?;
    let input: Seat = serde_json::from_slice(&body).map_err(|_| tara_db::Error(StatusCode::BAD_REQUEST, "Send {\"left\": true or false}.".into()))?;
    meet.gather.seat(user.id, &code, input.left).await?;
    Ok(StatusCode::NO_CONTENT)
}
