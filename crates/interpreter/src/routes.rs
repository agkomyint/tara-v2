//! The one route that carries sound; everything else is an action at `/v1/apps/interpreter`. Who may call it is
//! who may run the app's actions: a session, a Taraspace key, or a Gateway key naming `orbits.apps.interpreter`.
//! Someone else's project is a 404.
use std::time::Duration;

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::post,
};
use serde::Deserialize;
use serde_json::Value;
use tara_db::{Error, Result, bad};
use uuid::Uuid;

use crate::{Interpreter, rules};

const SCOPE: &str = "orbits.apps.interpreter";

pub fn router(interpreter: Interpreter) -> Router {
    Router::new()
        .route("/v1/interpreter/projects/{project}/sound", post(sound))
        .layer(DefaultBodyLimit::max(rules::MAX_AUDIO + 1024))
        .with_state(interpreter)
}

#[derive(Deserialize)]
struct Once {
    /// Names this piece, so sending it twice keeps one.
    once: String,
}

async fn sound(
    State(interpreter): State<Interpreter>,
    Path(project): Path<Uuid>,
    Query(query): Query<Once>,
    headers: HeaderMap,
    body: Body,
) -> Result<(StatusCode, Json<Value>)> {
    let auth = interpreter
        .auth
        .as_ref()
        .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "The interpreter is off here".into()))?;
    let account = auth.gateway_paid(&headers, SCOPE).await?.id;
    if query.once.is_empty() || query.once.len() > 150 {
        return Err(bad("once is 1 to 150 characters"));
    }
    let body = tokio::time::timeout(Duration::from_secs(60), to_bytes(body, rules::MAX_AUDIO))
        .await
        .map_err(|_| bad("The upload was too slow"))?
        .map_err(|_| bad("A piece of sound is at most 3 MB"))?;
    let once = format!("sound:{}", query.once);
    Ok((StatusCode::CREATED, Json(interpreter.add_audio(account, project, &body, &once).await?)))
}
