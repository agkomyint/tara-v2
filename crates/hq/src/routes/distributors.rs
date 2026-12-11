//! Distributors in HQ: their applications, their stock purchases (approved once the payment is seen) and their
//! discount. What may change is decided in `tara_distributors::staff`; each change has an audit row, saved with it.
use axum::{
    Json,
    extract::{Extension, Path, State},
};
use serde::Deserialize;
use serde_json::Value;
use tara_db::{Error, Result, StatusCode};
use tara_distributors::staff::{self, Decided};
use uuid::Uuid;

use super::{account_id, reason};
use crate::{
    Hq,
    access::{Permission, Staff},
    audit::{self, Change, Origin},
};

pub async fn list(State(hq): State<Hq>, Extension(by): Extension<Staff>) -> Result<Json<Value>> {
    Ok(Json(staff::overview(&hq.db, by.allows(Permission::SeeAccounts)).await?))
}

#[derive(Deserialize)]
pub struct Decision {
    approve: bool,
    /// For an application: the discount it starts with.
    #[serde(default)]
    discount_bps: i32,
    /// Shown to the distributor.
    #[serde(default)]
    note: String,
    reason: String,
}

fn id(raw: &str) -> Result<Uuid> {
    raw.parse().map_err(|_| Error(StatusCode::NOT_FOUND, "There is no such thing".into()))
}

/// Nobody decides their own, except an owner: while there is one person, nobody else could.
fn not_own(by: &Staff, account: Uuid) -> Result<()> {
    if account == by.user_id && !by.owner {
        return Err(Error(StatusCode::FORBIDDEN, "Ask someone else to decide this; it is your own".into()));
    }
    Ok(())
}

/// Writes the audit row for what `decided` changed and saves both.
async fn finish(
    mut tx: sqlx::Transaction<'_, sqlx::Postgres>,
    by: &Staff,
    origin: &Origin,
    action: &str,
    target: Uuid,
    why: &str,
    decided: Decided,
) -> Result<Json<Value>> {
    not_own(by, decided.account)?;
    audit::write(
        &mut tx,
        Some(by),
        origin,
        Change {
            category: "money",
            action,
            target: &target.to_string(),
            before: decided.before,
            after: decided.after.clone(),
            reason: why,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(decided.after))
}

pub async fn application(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Path(raw): Path<String>,
    Json(input): Json<Decision>,
) -> Result<Json<Value>> {
    let target = id(&raw)?;
    let why = reason(&input.reason)?;
    let action = if input.approve { "distributor.approve" } else { "distributor.reject" };
    let mut tx = hq.db.begin().await?;
    let decided = staff::review_application(&mut tx, target, input.approve, input.discount_bps, &input.note, by.user_id).await?;
    finish(tx, &by, &origin, action, target, why, decided).await
}

pub async fn purchase(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Path(raw): Path<String>,
    Json(input): Json<Decision>,
) -> Result<Json<Value>> {
    let target = id(&raw)?;
    let why = reason(&input.reason)?;
    let action = if input.approve { "stock.approve" } else { "stock.reject" };
    let mut tx = hq.db.begin().await?;
    let decided = staff::review_purchase(&mut tx, target, input.approve, &input.note, by.user_id).await?;
    finish(tx, &by, &origin, action, target, why, decided).await
}

#[derive(Deserialize)]
pub struct Settings {
    discount_bps: Option<i32>,
    active: Option<bool>,
    reason: String,
}

pub async fn set(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    path: Path<String>,
    Json(input): Json<Settings>,
) -> Result<Json<Value>> {
    let account = account_id(path)?;
    let why = reason(&input.reason)?;
    let mut tx = hq.db.begin().await?;
    let decided = staff::set(&mut tx, account, input.discount_bps, input.active).await?;
    finish(tx, &by, &origin, "distributor.change", account, why, decided).await
}
