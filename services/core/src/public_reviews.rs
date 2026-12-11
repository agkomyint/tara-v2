//! Reviews for people who are not signed in: the five newest, and one review by its link. Nothing here lists more, so
//! the rest stays behind sign-in and a review's link is only known to whoever was given it. Only live reviews exist
//! here; a hidden or taken-down one is a 404. No picture and no id of a person is returned.
use axum::{
    Json, Router,
    extract::{Path, State},
    routing::get,
};
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};
use tara_reviews::Reviews;
use uuid::Uuid;

pub fn router(reviews: Reviews) -> Router {
    Router::new()
        .route("/v1/public/reviews", get(latest))
        .route("/v1/public/reviews/{id}", get(one))
        .with_state(reviews)
}

async fn latest(State(reviews): State<Reviews>) -> Result<Json<Value>> {
    Ok(Json(json!({ "reviews": reviews.public_latest().await? })))
}

async fn one(State(reviews): State<Reviews>, Path(id): Path<String>) -> Result<Json<Value>> {
    let id = Uuid::parse_str(&id).map_err(|_| Error(StatusCode::NOT_FOUND, "Nothing is reviewed there".into()))?;
    let (review, item, more) = reviews.public_one(id).await?;
    Ok(Json(json!({ "review": review, "item": item, "more": more })))
}
