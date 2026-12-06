//! Gather's matching: what it is doing, and running a round early.
use axum::{
    Json,
    extract::{Extension, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::Result;
use tara_gather::Gather;

use super::reason;
use crate::{
    Hq,
    access::Staff,
    audit::{self, Change, Origin},
};

pub async fn view(State(hq): State<Hq>) -> Result<Json<Value>> {
    Ok(Json(Gather::new(hq.db.clone()).inspect().await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunRound {
    reason: String,
}

pub async fn run_round(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Json(input): Json<RunRound>,
) -> Result<Json<Value>> {
    let why = reason(&input.reason)?;
    // Written first: a round that ran must never be missing from the record.
    let mut tx = hq.db.begin().await?;
    audit::write(
        &mut tx,
        Some(&by),
        &origin,
        Change {
            category: "settings",
            action: "gather.round",
            target: "gather",
            before: json!(null),
            after: json!({ "asked": true }),
            reason: why,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!(Gather::new(hq.db.clone()).round().await?)))
}
