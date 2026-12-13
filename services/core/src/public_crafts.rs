//! The crafts archive for people who are not signed in. It is public knowledge already (Wikimedia Commons pictures
//! with their credit, and links to sources), holds nothing about any member, and nobody writes to it, so the whole
//! archive is readable here: the list, and one craft by its id.
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
use serde::Deserialize;
use serde_json::Value;
use tara_crafts::Crafts;
use tara_db::Result;

pub fn router(crafts: Crafts) -> Router {
    Router::new()
        .route("/v1/public/crafts", get(list))
        .route("/v1/public/crafts/{id}", get(one))
        .with_state(crafts)
}

#[derive(Deserialize)]
struct Find {
    #[serde(default)]
    q: String,
    country: Option<String>,
}

/// Every craft that matches (80 in all, so one page holds them).
async fn list(State(crafts): State<Crafts>, Query(find): Query<Find>) -> Result<Json<Value>> {
    let q: String = find.q.chars().take(200).collect();
    let mut found = crafts.search(&q, find.country.as_deref(), 200, 0).await?;
    found["countries"] = crafts.countries().await?["countries"].take();
    Ok(Json(found))
}

async fn one(State(crafts): State<Crafts>, Path(id): Path<String>) -> Result<Json<Value>> {
    Ok(Json(crafts.read(&id).await?))
}
