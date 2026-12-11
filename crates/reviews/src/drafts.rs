//! Drafts: private, resumable, autosaved. Nothing here is visible to anyone but
//! the writer until `publish_draft` validates the full review and posts it.
use serde::{Deserialize, Serialize};
use sqlx::{Row as _, postgres::PgRow};
use uuid::Uuid;

use super::{Dimension, MAX_BODY, MAX_LINE, MAX_POINT, MAX_POINTS, MAX_PRICE, Price, ReviewContext, Reviews, kind, text};
use tara_db::{Error, Result, StatusCode, bad};

/// A full snapshot of the composer. Anything but the ids may be empty;
/// publishing fills in nothing and rejects the incomplete.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftSave {
    #[serde(default)]
    pub draft_id: Option<Uuid>,
    #[serde(default)]
    pub entity_id: Option<Uuid>,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub item_name: String,
    #[serde(default)]
    pub place: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub stars: Option<i16>,
    #[serde(default)]
    pub pros: Vec<String>,
    #[serde(default)]
    pub cons: Vec<String>,
    #[serde(default)]
    pub price: Option<Price>,
    #[serde(default)]
    pub anonymous: bool,
    #[serde(default)]
    pub context: ReviewContext,
    #[serde(default)]
    pub recommendation: Option<String>,
    #[serde(default)]
    pub dimensions: Vec<Dimension>,
    #[serde(default)]
    pub experience_date: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub id: Uuid,
    pub entity_id: Option<Uuid>,
    pub kind: Option<String>,
    pub item_name: Option<String>,
    pub place: Option<String>,
    pub title: Option<String>,
    pub body: Option<String>,
    pub stars: Option<i16>,
    pub pros: Vec<String>,
    pub cons: Vec<String>,
    pub price: Option<Price>,
    pub anonymous: bool,
    pub context: super::Json,
    pub recommendation: Option<String>,
    pub dimensions: Vec<Dimension>,
    pub experience_date: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

fn draft(row: &PgRow) -> Draft {
    let hundredths: Option<i64> = row.get("price_hundredths");
    let currency: Option<String> = row.get("price_currency");
    let context: sqlx::types::Json<super::Json> = row.get("context");
    let dimensions: sqlx::types::Json<Vec<Dimension>> = row.get("dimensions");
    Draft {
        id: row.get("id"),
        entity_id: row.get("entity_id"),
        kind: row.get("kind"),
        item_name: row.get("item_name"),
        place: row.get("place"),
        title: row.get("title"),
        body: row.get("body"),
        stars: row.get("stars"),
        pros: row.get("pros"),
        cons: row.get("cons"),
        price: hundredths.zip(currency).map(|(amount, currency)| Price {
            amount: amount as f64 / 100.0,
            currency,
        }),
        anonymous: row.get("anonymous"),
        context: context.0,
        recommendation: row.get("recommendation"),
        dimensions: dimensions.0,
        experience_date: row.get("experience_date"),
        created_at: row.get("created"),
        updated_at: row.get("updated"),
    }
}

const DRAFT_COLUMNS: &str = "id, entity_id, kind, item_name, place, title, body, stars, pros, cons,
     price_hundredths, price_currency, context, recommendation, dimensions,
     to_char(experience_date, 'YYYY-MM-DD') AS experience_date, anonymous,
     to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created,
     to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS updated";

/// Empty stays empty; anything written must fit. Normalizes like a posted review.
fn maybe_kind(value: &str) -> Result<Option<String>> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    kind(trimmed).map(Some)
}

fn maybe_text(value: &str, max: usize, what: &str) -> Result<Option<String>> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    text(trimmed, max, what).map(Some)
}

fn maybe_points(values: &[String]) -> Result<Vec<String>> {
    if values.len() > MAX_POINTS {
        return Err(bad("At most 6 good points and 6 bad points"));
    }
    values
        .iter()
        .map(|value| {
            let trimmed = value.trim();
            if trimmed.is_empty() || trimmed.chars().count() > MAX_POINT || trimmed.contains('\0') {
                return Err(bad("Each point is 1 to 160 characters, or leave the line out"));
            }
            Ok(trimmed.to_owned())
        })
        .collect()
}

fn maybe_price(price: Option<Price>) -> Result<(Option<i64>, Option<String>)> {
    let Some(price) = price else { return Ok((None, None)) };
    let currency = price.currency.trim().to_ascii_uppercase();
    let sound = price.amount >= 0.01 && price.amount <= MAX_PRICE;
    if !sound || currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err(bad("A price is an amount above zero and a three-letter currency"));
    }
    Ok((Some((price.amount * 100.0).round() as i64), Some(currency)))
}

fn maybe_recommendation(value: Option<String>) -> Result<Option<String>> {
    match value {
        None => Ok(None),
        Some(value) if value.trim().is_empty() => Ok(None),
        Some(value) => super::recommendation(Some(value)),
    }
}

fn maybe_experience_date(value: Option<String>) -> Result<Option<String>> {
    match value {
        None => Ok(None),
        Some(value) if value.trim().is_empty() => Ok(None),
        Some(value) => super::experience_date(Some(value)),
    }
}

impl Reviews {
    /// Creates a draft, or overwrites one's own. Never asks: autosave calls this.
    pub async fn save_draft(&self, account: Uuid, save: DraftSave) -> Result<Draft> {
        if save.place.contains('\0') {
            return Err(bad("That place cannot be written"));
        }
        match save.stars {
            Some(stars) if !(1..=5).contains(&stars) => return Err(bad("Stars are 1 to 5")),
            _ => {}
        }
        if let Some(entity_id) = save.entity_id {
            let live: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.entity WHERE id = $1 AND status = 'active')")
                .bind(entity_id)
                .fetch_one(&self.db)
                .await?;
            if !live {
                return Err(bad("That page is closed to new reviews"));
            }
        }
        let (hundredths, currency) = maybe_price(save.price)?;
        let row = if let Some(id) = save.draft_id {
            sqlx::query(&format!(
                "UPDATE core.review_draft SET entity_id = $3, kind = $4, item_name = $5, place = $6,
                     title = $7, body = $8, stars = $9, pros = $10, cons = $11,
                     price_hundredths = $12, price_currency = $13, anonymous = $14,
                     context = $15, recommendation = $16, dimensions = $17, experience_date = $18::date,
                     updated_at = now()
                  WHERE id = $1 AND author_id = $2 RETURNING {DRAFT_COLUMNS}"
            ))
            .bind(id)
            .bind(account)
            .bind(save.entity_id)
            .bind(maybe_kind(&save.kind)?)
            .bind(maybe_text(&save.item_name, MAX_LINE, "the name")?)
            .bind(maybe_text(&save.place, MAX_LINE, "the place")?)
            .bind(maybe_text(&save.title, MAX_LINE, "a headline")?)
            .bind(maybe_text(&save.body, MAX_BODY, "the review")?)
            .bind(save.stars)
            .bind(maybe_points(&save.pros)?)
            .bind(maybe_points(&save.cons)?)
            .bind(hundredths)
            .bind(currency)
            .bind(save.anonymous)
            .bind(sqlx::types::Json(super::context(&save.context)?))
            .bind(maybe_recommendation(save.recommendation)?)
            .bind(sqlx::types::Json(super::dimensions(&save.dimensions)?))
            .bind(maybe_experience_date(save.experience_date)?)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such draft".into()))?
        } else {
            let id = Uuid::new_v4();
            sqlx::query(&format!(
                "INSERT INTO core.review_draft (id, author_id, entity_id, kind, item_name, place, title, body,
                     stars, pros, cons, price_hundredths, price_currency, anonymous,
                     context, recommendation, dimensions, experience_date)
                  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                     $15, $16, $17, $18::date) RETURNING {DRAFT_COLUMNS}"
            ))
            .bind(id)
            .bind(account)
            .bind(save.entity_id)
            .bind(maybe_kind(&save.kind)?)
            .bind(maybe_text(&save.item_name, MAX_LINE, "the name")?)
            .bind(maybe_text(&save.place, MAX_LINE, "the place")?)
            .bind(maybe_text(&save.title, MAX_LINE, "a headline")?)
            .bind(maybe_text(&save.body, MAX_BODY, "the review")?)
            .bind(save.stars)
            .bind(maybe_points(&save.pros)?)
            .bind(maybe_points(&save.cons)?)
            .bind(hundredths)
            .bind(currency)
            .bind(save.anonymous)
            .bind(sqlx::types::Json(super::context(&save.context)?))
            .bind(maybe_recommendation(save.recommendation)?)
            .bind(sqlx::types::Json(super::dimensions(&save.dimensions)?))
            .bind(maybe_experience_date(save.experience_date)?)
            .fetch_one(&self.db)
            .await?
        };
        Ok(draft(&row))
    }

    /// One's own drafts, newest first.
    pub async fn list_drafts(&self, account: Uuid) -> Result<Vec<Draft>> {
        let rows = sqlx::query(&format!(
            "SELECT {DRAFT_COLUMNS} FROM core.review_draft WHERE author_id = $1 ORDER BY updated_at DESC, id LIMIT 100"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows.iter().map(draft).collect())
    }

    /// Deletes one's own draft.
    pub async fn delete_draft(&self, account: Uuid, id: Uuid) -> Result<()> {
        let gone = sqlx::query("DELETE FROM core.review_draft WHERE id = $1 AND author_id = $2")
            .bind(id)
            .bind(account)
            .execute(&self.db)
            .await?
            .rows_affected();
        if gone == 0 {
            return Err(Error(StatusCode::NOT_FOUND, "No such draft".into()));
        }
        Ok(())
    }

    /// Validates a draft like a posted review, posts it once per `once`, and
    /// deletes the draft. Repeating with the same `once` returns the same review.
    pub async fn publish_draft(&self, account: Uuid, id: Uuid, once: &str) -> Result<(Uuid, String)> {
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        if let Some(row) = sqlx::query("SELECT id, item FROM core.review WHERE author_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?
        {
            return Ok((row.get("id"), row.get("item")));
        }
        let saved: Option<PgRow> = sqlx::query(&format!("SELECT {DRAFT_COLUMNS} FROM core.review_draft WHERE id = $1 AND author_id = $2"))
            .bind(id)
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?;
        let saved = saved
            .map(|row| draft(&row))
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such draft".into()))?;
        let fields = super::Fields {
            kind: saved.kind.ok_or_else(|| bad("Give the review a kind first"))?,
            item_name: saved.item_name.ok_or_else(|| bad("Name what is reviewed first"))?,
            place: saved.place,
            entity_id: saved.entity_id,
            context: serde_json::from_value(saved.context).unwrap_or_default(),
            recommendation: saved.recommendation,
            dimensions: saved.dimensions,
            experience_date: saved.experience_date,
            title: saved.title.ok_or_else(|| bad("Write a headline first"))?,
            body: saved.body.ok_or_else(|| bad("Write the review first"))?,
            stars: saved.stars.ok_or_else(|| bad("Give 1 to 5 stars first"))?,
            pros: saved.pros,
            cons: saved.cons,
            price: saved.price,
            anonymous: saved.anonymous,
        }
        .checked()?;
        let item = self.item_for(&fields).await?;
        let entity_id = self
            .entity_id_for(fields.entity_id, &fields.kind, &fields.item_name, fields.place.as_deref(), &item)
            .await?;
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.review WHERE author_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= super::POSTS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough reviews for one day".into()));
        }
        let review_id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO core.review (id, author_id, kind, item_name, place, item, entity_id, context, recommendation, dimensions, experience_date, title, body, stars, pros, cons,
                 price_hundredths, price_currency, anonymous, once)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, $13, $14, $15, $16, $17, $18, $19, $20)",
        )
        .bind(review_id)
        .bind(account)
        .bind(&fields.kind)
        .bind(&fields.item_name)
        .bind(&fields.place)
        .bind(&item)
        .bind(entity_id)
        .bind(sqlx::types::Json(serde_json::json!({
            "relationship": fields.context.relationship,
            "duration": fields.context.duration,
            "firstHand": fields.context.first_hand,
        })))
        .bind(&fields.recommendation)
        .bind(sqlx::types::Json(&fields.dimensions))
        .bind(&fields.experience_date)
        .bind(&fields.title)
        .bind(&fields.body)
        .bind(fields.stars)
        .bind(&fields.pros)
        .bind(&fields.cons)
        .bind(fields.hundredths())
        .bind(fields.currency())
        .bind(fields.anonymous)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM core.review_draft WHERE id = $1 AND author_id = $2")
            .bind(id)
            .bind(account)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok((review_id, item))
    }
}
