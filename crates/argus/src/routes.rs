//! The two routes that carry picture bytes; everything else is an action at `/v1/apps/argus`. Who may call them is
//! who may run ARGUS's actions: a session, a Taraspace key, or a Gateway key naming `orbits.apps.argus`. Someone
//! else's project or picture is a 404.
use std::time::Duration;

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use tara_db::{Error, Result, bad};
use uuid::Uuid;

use crate::{Argus, rules};

const SCOPE: &str = "orbits.apps.argus";

pub fn router(argus: Argus) -> Router {
    Router::new()
        .route("/v1/argus/projects/{project}/pictures", post(add))
        .route("/v1/argus/pictures/{upload}", get(picture))
        .layer(DefaultBodyLimit::max(rules::MAX_PICTURE + 1024))
        .with_state(argus)
}

impl Argus {
    async fn caller(&self, headers: &HeaderMap) -> Result<Uuid> {
        let auth = self
            .auth
            .as_ref()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "ARGUS is off here".into()))?;
        Ok(auth.gateway_paid(headers, SCOPE).await?.id)
    }
}

#[derive(Deserialize)]
struct Named {
    #[serde(default)]
    name: String,
}

async fn add(
    State(argus): State<Argus>,
    Path(project): Path<Uuid>,
    Query(query): Query<Named>,
    headers: HeaderMap,
    body: Body,
) -> Result<(StatusCode, Json<crate::Upload>)> {
    let account = argus.caller(&headers).await?;
    let body = tokio::time::timeout(Duration::from_secs(120), to_bytes(body, rules::MAX_PICTURE))
        .await
        .map_err(|_| bad("The upload was too slow"))?
        .map_err(|_| bad("A picture is at most 8 MB"))?;
    let named = headers.get(header::CONTENT_TYPE).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let upload = argus.add(account, project, &query.name, named, body).await?;
    tracing::info!(upload = %upload.id, project = %project, account = %account, size = upload.size, "argus picture added");
    Ok((StatusCode::CREATED, Json(upload)))
}

async fn picture(State(argus): State<Argus>, Path(upload): Path<Uuid>, headers: HeaderMap) -> Result<Response> {
    let account = argus.caller(&headers).await?;
    let (content_type, bytes) = argus.picture(account, upload).await?;
    Ok((
        [
            (header::CONTENT_TYPE, content_type),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox".to_owned()),
            (header::CACHE_CONTROL, "private, max-age=3600".to_owned()),
        ],
        bytes,
    )
        .into_response())
}
