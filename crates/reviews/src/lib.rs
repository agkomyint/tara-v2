//! Reviews: what members wrote about hotels, food, products, places and the like. This crate owns `core.review` and
//! `core.review_report`. Every member reads live reviews; only the writer changes one; nothing is deleted. A reader
//! sees a first name or "Anonymous", never who the writer is.
#![forbid(unsafe_code)]

mod drafts;
mod entities;
mod templates;
mod tools;

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use drafts::{Draft, DraftSave};
pub use entities::{Entity, EntityPage, RelatedEntity, UpdateEntity};
pub use templates::{dimensions_for, relationships_for};
pub use tools::Spec;

pub const SUGGESTED_KINDS: [&str; 11] = [
    "hotel", "food", "product", "place", "service", "app", "other", "crypto", "token", "protocol", "chain",
];
/// A kind is a free-text tag: 1 to 30 lowercase letters, numbers and dashes.
pub const MAX_KIND: usize = 30;
/// Reports from this many different people hide a review.
pub const REPORTS_TO_HIDE: i64 = 3;
pub const POSTS_PER_DAY: i64 = 20;
pub const REPORTS_PER_DAY: i64 = 30;
pub const MAX_LINE: usize = 120;
pub const MAX_BODY: usize = 4000;
pub const MAX_POINTS: usize = 6;
pub const MAX_POINT: usize = 160;
const MAX_REASON: usize = 500;
const MAX_PRICE: f64 = 1e9;
const MAX_SEARCH_WORDS: usize = 8;
const PAGE: i64 = 60;
/// What a signed-out visitor is shown of the newest reviews, and of the same thing beside a shared one.
const PUBLIC_LATEST: i64 = 5;
const PUBLIC_MORE: usize = 3;

#[derive(Clone)]
pub struct Reviews {
    db: PgPool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Price {
    pub amount: f64,
    pub currency: String,
}

/// One named rating inside a review, e.g. culture 4 with a note.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Dimension {
    pub id: String,
    pub score: i16,
    #[serde(default)]
    pub note: String,
}

/// The writer's relationship with what they review.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewContext {
    #[serde(default)]
    pub relationship: String,
    #[serde(default)]
    pub duration: String,
    #[serde(default)]
    pub first_hand: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct Author {
    pub name: String,
    pub image: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub id: Uuid,
    pub kind: String,
    pub item_name: String,
    pub place: Option<String>,
    /// The address of the reviewed thing, shared by every review of it.
    pub item: String,
    /// The canonical entity reviewed. Always set on new writes.
    pub entity_id: Option<Uuid>,
    pub title: String,
    pub body: String,
    pub stars: i16,
    pub pros: Vec<String>,
    pub cons: Vec<String>,
    pub price: Option<Price>,
    pub author: Author,
    pub status: String,
    pub mine: bool,
    pub created_at: String,
    /// True once the writer has changed it; the versions are the writer's own to read.
    pub edited: bool,
    /// `{relationship, duration, firstHand}`; empty when not said.
    pub context: Json,
    /// recommend, neutral or not_recommend; absent when not said.
    pub recommendation: Option<String>,
    /// Named 1-to-5 scores; empty when not said.
    pub dimensions: Vec<Dimension>,
    /// When the experience happened, YYYY-MM-DD; absent when not said.
    pub experience_date: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Item {
    pub item: String,
    pub kind: String,
    pub name: String,
    pub place: Option<String>,
    /// To one decimal, over the live reviews.
    pub average: f64,
    pub count: i64,
}

#[derive(Debug, Serialize)]
pub struct KindCount {
    pub kind: String,
    pub count: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KindSuggestion {
    pub kind: String,
    pub item: String,
    pub item_name: String,
    pub count: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewReview {
    pub kind: String,
    pub item_name: String,
    pub place: Option<String>,
    pub title: String,
    pub body: String,
    pub stars: i16,
    #[serde(default)]
    pub pros: Vec<String>,
    #[serde(default)]
    pub cons: Vec<String>,
    pub price: Option<Price>,
    #[serde(default)]
    pub anonymous: bool,
    /// A page picked in the composer. When absent the entity is resolved from the name.
    #[serde(default)]
    pub entity_id: Option<Uuid>,
    #[serde(default)]
    pub context: ReviewContext,
    #[serde(default)]
    pub recommendation: Option<String>,
    #[serde(default)]
    pub dimensions: Vec<Dimension>,
    #[serde(default)]
    pub experience_date: Option<String>,
}

/// Only what is given changes. An empty `place` and a null `price` clear them.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewChange {
    pub review_id: Uuid,
    pub kind: Option<String>,
    pub item_name: Option<String>,
    pub place: Option<String>,
    pub title: Option<String>,
    pub body: Option<String>,
    pub stars: Option<i16>,
    pub pros: Option<Vec<String>>,
    pub cons: Option<Vec<String>>,
    #[serde(default, deserialize_with = "given")]
    pub price: Option<Option<Price>>,
    pub anonymous: Option<bool>,
    /// True takes the review down; false puts it back.
    pub archived: Option<bool>,
    /// Move the review to another page. Rarely used.
    #[serde(default)]
    pub entity_id: Option<Uuid>,
    pub context: Option<ReviewContext>,
    #[serde(default, deserialize_with = "given")]
    pub recommendation: Option<Option<String>>,
    pub dimensions: Option<Vec<Dimension>>,
    #[serde(default, deserialize_with = "given")]
    pub experience_date: Option<Option<String>>,
}

fn given<'de, T: serde::de::Deserialize<'de>, D: serde::Deserializer<'de>>(from: D) -> std::result::Result<Option<Option<T>>, D::Error> {
    Option::deserialize(from).map(Some)
}

/// What is written, once it has been checked.
struct Fields {
    kind: String,
    item_name: String,
    place: Option<String>,
    entity_id: Option<Uuid>,
    context: ReviewContext,
    recommendation: Option<String>,
    dimensions: Vec<Dimension>,
    experience_date: Option<String>,
    title: String,
    body: String,
    stars: i16,
    pros: Vec<String>,
    cons: Vec<String>,
    price: Option<Price>,
    anonymous: bool,
}

impl Fields {
    fn hundredths(&self) -> Option<i64> {
        self.price.as_ref().map(|price| (price.amount * 100.0).round() as i64)
    }

    fn currency(&self) -> Option<&str> {
        self.price.as_ref().map(|price| price.currency.as_str())
    }

    fn checked(self) -> Result<Self> {
        if !(1..=5).contains(&self.stars) {
            return Err(bad("Stars are 1 to 5"));
        }
        let price = match self.price {
            None => None,
            Some(price) => {
                let currency = price.currency.trim().to_ascii_uppercase();
                let sound = price.amount >= 0.01 && price.amount <= MAX_PRICE;
                if !sound || currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_uppercase()) {
                    return Err(bad("A price is an amount above zero and a three-letter currency"));
                }
                Some(Price {
                    amount: price.amount,
                    currency,
                })
            }
        };
        Ok(Self {
            kind: kind(&self.kind)?,
            item_name: text(&self.item_name, MAX_LINE, "the name")?,
            place: match self.place.as_deref().map(str::trim) {
                None | Some("") => None,
                Some(place) => Some(text(place, MAX_LINE, "the place")?),
            },
            title: text(&self.title, MAX_LINE, "a headline")?,
            body: text(&self.body, MAX_BODY, "the review")?,
            stars: self.stars,
            pros: points(&self.pros)?,
            cons: points(&self.cons)?,
            price,
            anonymous: self.anonymous,
            entity_id: self.entity_id,
            context: context(&self.context)?,
            recommendation: recommendation(self.recommendation)?,
            dimensions: dimensions(&self.dimensions)?,
            experience_date: experience_date(self.experience_date)?,
        })
    }
}

const MAX_DIMENSIONS: usize = 8;
const MAX_DIMENSION_ID: usize = 30;
const MAX_DIMENSION_NOTE: usize = 160;
const MAX_RELATIONSHIP: usize = 60;
const MAX_DURATION: usize = 120;

/// Trimmed and within its limits; the template lists what the composer offers.
fn context(value: &ReviewContext) -> Result<ReviewContext> {
    let relationship = value.relationship.trim();
    let duration = value.duration.trim();
    if relationship.contains('\0') || relationship.chars().count() > MAX_RELATIONSHIP {
        return Err(bad("A relationship is at most 60 characters"));
    }
    if duration.contains('\0') || duration.chars().count() > MAX_DURATION {
        return Err(bad("A duration is at most 120 characters"));
    }
    Ok(ReviewContext {
        relationship: relationship.to_owned(),
        duration: duration.to_owned(),
        first_hand: value.first_hand,
    })
}

fn recommendation(value: Option<String>) -> Result<Option<String>> {
    let Some(value) = value.map(|value| value.trim().to_lowercase()) else {
        return Ok(None);
    };
    if value.is_empty() {
        return Ok(None);
    }
    if !["recommend", "neutral", "not_recommend"].contains(&value.as_str()) {
        return Err(bad("A recommendation is recommend, neutral or not_recommend"));
    }
    Ok(Some(value))
}

/// Each dimension once, with a 1-to-5 score and an optional short note.
fn dimensions(values: &[Dimension]) -> Result<Vec<Dimension>> {
    if values.len() > MAX_DIMENSIONS {
        return Err(bad("At most 8 evaluation dimensions"));
    }
    let mut seen = std::collections::HashSet::new();
    values
        .iter()
        .map(|dimension| {
            let id = dimension.id.trim().to_lowercase();
            if id.is_empty() || id.len() > MAX_DIMENSION_ID || !id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
                return Err(bad("A dimension is 1 to 30 lowercase letters, numbers and dashes"));
            }
            if !(1..=5).contains(&dimension.score) {
                return Err(bad("Dimension scores are 1 to 5"));
            }
            let note = dimension.note.trim();
            if note.contains('\0') || note.chars().count() > MAX_DIMENSION_NOTE {
                return Err(bad("A dimension note is at most 160 characters"));
            }
            if !seen.insert(id.clone()) {
                return Err(bad("Each dimension once"));
            }
            Ok(Dimension {
                id,
                score: dimension.score,
                note: note.to_owned(),
            })
        })
        .collect()
}

/// A calendar date, YYYY-MM-DD, not in the future.
fn experience_date(value: Option<String>) -> Result<Option<String>> {
    let Some(value) = value.map(|value| value.trim().to_owned()) else {
        return Ok(None);
    };
    if value.is_empty() {
        return Ok(None);
    }
    let parts: Vec<&str> = value.split('-').collect();
    let valid = parts.len() == 3
        && parts[0].len() == 4
        && parts[1].len() == 2
        && parts[2].len() == 2
        && parts.iter().all(|part| part.bytes().all(|b| b.is_ascii_digit()));
    let days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let valid = valid && {
        let month: usize = parts[1].parse().unwrap_or(0);
        let day: usize = parts[2].parse().unwrap_or(0);
        (1..=12).contains(&month) && (1..=days[month - 1]).contains(&day)
    };
    if !valid {
        return Err(bad("An experience date is YYYY-MM-DD"));
    }
    Ok(Some(value))
}

/// Trimmed, not empty and not too long.
fn text(value: &str, max: usize, what: &str) -> Result<String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max || value.contains('\0') {
        return Err(bad(&format!("Write {what} of 1 to {max} characters")));
    }
    Ok(value.to_owned())
}

fn points(values: &[String]) -> Result<Vec<String>> {
    if values.len() > MAX_POINTS {
        return Err(bad("At most 6 good points and 6 bad points"));
    }
    values.iter().map(|value| text(value, MAX_POINT, "each point")).collect()
}

fn kind(value: &str) -> Result<String> {
    let normalized = value.trim().to_lowercase();
    if !(1..=MAX_KIND).contains(&normalized.len()) || !normalized.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return Err(bad("A kind is 1 to 30 lowercase letters, numbers and dashes"));
    }
    Ok(normalized)
}

/// Letters and numbers in lower case, everything between them one dash. `value` has been through NFKD, and the
/// marks that leaves on Latin letters are dropped.
fn slug_part(value: &str) -> String {
    let plain: String = value.chars().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect();
    plain
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

/// The same thing reviewed twice lands on one address, whatever the capitals or accents. None for a name with no
/// letters or numbers.
fn item_of(kind: &str, name: &str, place: &str) -> Option<String> {
    let name = slug_part(name);
    if name.is_empty() {
        return None;
    }
    let place = slug_part(place);
    let parts: Vec<&str> = [kind, &name, &place].into_iter().filter(|part| !part.is_empty()).collect();
    let item: String = parts.join("-").chars().take(MAX_LINE).collect();
    Some(item.trim_end_matches('-').to_owned())
}

/// The public name: the first name, or "Anonymous".
fn shown(name: Option<&str>, anonymous: bool) -> String {
    if anonymous {
        return "Anonymous".into();
    }
    name.and_then(|name| name.split_whitespace().next()).unwrap_or("Member").to_owned()
}

fn gone() -> Error {
    Error(StatusCode::NOT_FOUND, "No such review".into())
}

// Every query that shows a review selects these. $1 is the reader. A switched-off account's reviews are not shown.
const REVIEW: &str = "r.id, r.entity_id, r.kind, r.item_name, r.place, r.item, r.title, r.body, r.stars, r.pros, r.cons,
     r.price_hundredths, r.price_currency, r.context, r.recommendation, r.dimensions,
     to_char(r.experience_date, 'YYYY-MM-DD') AS experience_date,
     r.anonymous, r.status, EXISTS (SELECT 1 FROM core.review_history h WHERE h.review_id = r.id) AS edited,
     r.author_id = $1 AS mine, u.name, u.image,
     to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created
     FROM core.review r
     JOIN core.account a ON a.id = r.author_id AND a.active
     LEFT JOIN public.\"user\" u ON u.id = r.author_id";

/// Nothing that identifies a person to the public: no picture, and nothing of whose it is.
fn public(review: &mut Review) {
    review.author.image = None;
    review.mine = false;
    review.entity_id = None;
}

fn review(row: &PgRow) -> Review {
    let anonymous: bool = row.get("anonymous");
    let name: Option<String> = row.get("name");
    let hundredths: Option<i64> = row.get("price_hundredths");
    let currency: Option<String> = row.get("price_currency");
    let context: sqlx::types::Json<Json> = row.get("context");
    let dimensions: sqlx::types::Json<Vec<Dimension>> = row.get("dimensions");
    Review {
        id: row.get("id"),
        entity_id: row.get("entity_id"),
        kind: row.get("kind"),
        item_name: row.get("item_name"),
        place: row.get("place"),
        item: row.get("item"),
        title: row.get("title"),
        body: row.get("body"),
        stars: row.get("stars"),
        pros: row.get("pros"),
        cons: row.get("cons"),
        price: hundredths.zip(currency).map(|(amount, currency)| Price {
            amount: amount as f64 / 100.0,
            currency,
        }),
        author: Author {
            name: shown(name.as_deref(), anonymous),
            image: if anonymous { None } else { row.get("image") },
        },
        status: row.get("status"),
        mine: row.get("mine"),
        created_at: row.get("created"),
        edited: row.get("edited"),
        context: context.0,
        recommendation: row.get("recommendation"),
        dimensions: dimensions.0,
        experience_date: row.get("experience_date"),
    }
}

/// One kept version of a review: what it said before an edit. The writer's own to read.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewVersion {
    pub kind: String,
    pub item_name: String,
    pub place: Option<String>,
    pub item: String,
    pub entity_id: Option<Uuid>,
    pub title: String,
    pub body: String,
    pub stars: i16,
    pub pros: Vec<String>,
    pub cons: Vec<String>,
    pub price: Option<Price>,
    pub anonymous: bool,
    pub context: Json,
    pub recommendation: Option<String>,
    pub dimensions: Vec<Dimension>,
    pub experience_date: Option<String>,
    pub status: String,
    pub edited_at: String,
}

fn version(row: &PgRow) -> ReviewVersion {
    let hundredths: Option<i64> = row.get("price_hundredths");
    let currency: Option<String> = row.get("price_currency");
    let context: sqlx::types::Json<Json> = row.get("context");
    let dimensions: sqlx::types::Json<Vec<Dimension>> = row.get("dimensions");
    ReviewVersion {
        kind: row.get("kind"),
        item_name: row.get("item_name"),
        place: row.get("place"),
        item: row.get("item"),
        entity_id: row.get("entity_id"),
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
        status: row.get("status"),
        edited_at: row.get("edited"),
    }
}

impl Reviews {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    async fn item_for(&self, fields: &Fields) -> Result<String> {
        let row = sqlx::query("SELECT normalize($1, NFKD) AS name, normalize($2, NFKD) AS place")
            .bind(&fields.item_name)
            .bind(fields.place.as_deref().unwrap_or(""))
            .fetch_one(&self.db)
            .await?;
        item_of(&fields.kind, row.get("name"), row.get("place")).ok_or_else(|| bad("Give the name in letters or numbers"))
    }

    /// Live reviews, newest first, holding every word of `query` somewhere.
    pub async fn search(&self, reader: Uuid, query: &str, of_kind: Option<&str>, limit: Option<i64>) -> Result<Vec<Review>> {
        if query.contains('\0') {
            return Err(bad("That cannot be searched for"));
        }
        let words: Vec<String> = query.split_whitespace().take(MAX_SEARCH_WORDS).map(str::to_lowercase).collect();
        let of_kind = of_kind.map(kind).transpose()?;
        let sql = format!(
            "SELECT {REVIEW}
             WHERE r.status = 'live' AND ($2::text IS NULL OR r.kind = $2)
               AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) word WHERE strpos(lower(concat_ws(' ',
                   r.item_name, r.place, r.title, r.body, r.kind, array_to_string(r.pros, ' '), array_to_string(r.cons, ' '))), word) = 0)
             ORDER BY r.created_at DESC, r.id LIMIT $4"
        );
        let rows = sqlx::query(&sql)
            .bind(reader)
            .bind(of_kind)
            .bind(words)
            .bind(limit.unwrap_or(PAGE).clamp(1, PAGE))
            .fetch_all(&self.db)
            .await?;
        Ok(rows.iter().map(review).collect())
    }

    /// Every kind tag in use, most reviewed first. Free text, so this is the
    /// autocomplete source; the app seeds its list with `SUGGESTED_KINDS`.
    pub async fn kinds(&self) -> Result<Vec<KindCount>> {
        let rows = sqlx::query(
            "SELECT kind AS kind, count(*) AS count FROM core.review
              JOIN core.account a ON a.id = author_id AND a.active
              WHERE status = 'live' GROUP BY kind ORDER BY count DESC LIMIT 100",
        )
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| KindCount {
                kind: row.get("kind"),
                count: row.get("count"),
            })
            .collect())
    }

    /// Suggest a kind for a thing not yet reviewed, from live reviews of
    /// things with a matching name. Exact names first, then names containing
    /// each other. Tara calls this before posting so `BTC` reuses `crypto`
    /// instead of starting a second page as `product`.
    pub async fn suggest_kind(&self, item_name: &str, place: Option<&str>) -> Result<Vec<KindSuggestion>> {
        let name: String = item_name.trim().to_owned();
        if name.is_empty() || name.contains('\0') || name.chars().count() > MAX_LINE {
            return Err(bad("Give the name in 1 to 120 characters"));
        }
        let place = place.unwrap_or("").trim().to_owned();
        if place.contains('\0') || place.chars().count() > MAX_LINE {
            return Err(bad("Give the place in 0 to 120 characters"));
        }
        let rows = sqlx::query(
            "SELECT kind, item, item_name, count(*) AS count FROM core.review
              JOIN core.account a ON a.id = author_id AND a.active
              WHERE status = 'live'
                AND (lower(item_name) = lower($1)
                  OR strpos(lower(item_name), lower($1)) > 0
                  OR strpos(lower($1), lower(item_name)) > 0)
                AND ($2 = '' OR lower(coalesce(place, '')) = lower($2))
              GROUP BY kind, item, item_name ORDER BY count DESC LIMIT 10",
        )
        .bind(&name)
        .bind(&place)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| KindSuggestion {
                kind: row.get("kind"),
                item: row.get("item"),
                item_name: row.get("item_name"),
                count: row.get("count"),
            })
            .collect())
    }

    /// One thing and every live review of it.
    pub async fn item(&self, reader: Uuid, item: &str) -> Result<(Item, Vec<Review>)> {
        let missing = || Error(StatusCode::NOT_FOUND, "Nothing is reviewed there".into());
        if item.contains('\0') {
            return Err(missing());
        }
        let sql = format!("SELECT {REVIEW} WHERE r.item = $2 AND r.status = 'live' ORDER BY r.created_at DESC, r.id LIMIT {PAGE}");
        let found: Vec<Review> = sqlx::query(&sql)
            .bind(reader)
            .bind(item)
            .fetch_all(&self.db)
            .await?
            .iter()
            .map(review)
            .collect();
        let totals = sqlx::query(
            "SELECT count(*) AS count, coalesce(round(avg(r.stars), 1), 0)::float8 AS average
             FROM core.review r JOIN core.account a ON a.id = r.author_id AND a.active
             WHERE r.item = $1 AND r.status = 'live'",
        )
        .bind(item)
        .fetch_one(&self.db)
        .await?;
        let first = found.first().ok_or_else(missing)?;
        let about = Item {
            item: first.item.clone(),
            kind: first.kind.clone(),
            name: first.item_name.clone(),
            place: first.place.clone(),
            average: totals.get("average"),
            count: totals.get("count"),
        };
        Ok((about, found))
    }

    /// For people who are not signed in: the newest few live reviews. Names only, never a picture or an id of a person.
    pub async fn public_latest(&self) -> Result<Vec<Review>> {
        let mut found = self.search(Uuid::nil(), "", None, Some(PUBLIC_LATEST)).await?;
        found.iter_mut().for_each(public);
        Ok(found)
    }

    /// For a shared link: one live review, the rating of the thing it is about, and a few other reviews of it. A review
    /// that is hidden or taken down does not exist here (404). Nobody is told who the writer is beyond what the review shows.
    pub async fn public_one(&self, id: Uuid) -> Result<(Review, Item, Vec<Review>)> {
        let sql = format!("SELECT {REVIEW} WHERE r.id = $2 AND r.status = 'live'");
        let row = sqlx::query(&sql)
            .bind(Uuid::nil())
            .bind(id)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "Nothing is reviewed there".into()))?;
        let mut one = review(&row);
        let (about, others) = self.item(Uuid::nil(), &one.item).await?;
        let mut more: Vec<Review> = others.into_iter().filter(|other| other.id != one.id).take(PUBLIC_MORE).collect();
        public(&mut one);
        more.iter_mut().for_each(public);
        Ok((one, about, more))
    }

    /// Everything the writer posted, taken-down and hidden ones included.
    pub async fn mine(&self, account: Uuid) -> Result<Vec<Review>> {
        let sql = format!("SELECT {REVIEW} WHERE r.author_id = $1 ORDER BY r.created_at DESC, r.id LIMIT 200");
        Ok(sqlx::query(&sql).bind(account).fetch_all(&self.db).await?.iter().map(review).collect())
    }

    /// Past versions of one review, newest first. The writer's own to read.
    pub async fn review_history(&self, account: Uuid, id: Uuid) -> Result<Vec<ReviewVersion>> {
        let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.review WHERE id = $1 AND author_id = $2)")
            .bind(id)
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if !owned {
            return Err(gone());
        }
        let rows = sqlx::query(
            "SELECT kind, item_name, place, item, entity_id, title, body, stars, pros, cons,
                price_hundredths, price_currency, context, recommendation, dimensions,
                to_char(experience_date, 'YYYY-MM-DD') AS experience_date, anonymous, status,
                to_char(edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS edited
              FROM core.review_history WHERE review_id = $1 ORDER BY edited_at DESC, id LIMIT 50",
        )
        .bind(id)
        .fetch_all(&self.db)
        .await?;
        Ok(rows.iter().map(version).collect())
    }

    /// Posts a review, once per `once`. Returns its id and the address of the thing.
    pub async fn post(&self, account: Uuid, new: NewReview, once: &str) -> Result<(Uuid, String)> {
        let fields = Fields {
            kind: new.kind,
            item_name: new.item_name,
            place: new.place,
            entity_id: new.entity_id,
            context: new.context,
            recommendation: new.recommendation,
            dimensions: new.dimensions,
            experience_date: new.experience_date,
            title: new.title,
            body: new.body,
            stars: new.stars,
            pros: new.pros,
            cons: new.cons,
            price: new.price,
            anonymous: new.anonymous,
        }
        .checked()?;
        // Worked out before the transaction: the pool is not asked for a second connection while one is held.
        let item = self.item_for(&fields).await?;
        let entity_id = self
            .entity_id_for(fields.entity_id, &fields.kind, &fields.item_name, fields.place.as_deref(), &item)
            .await?;
        let mut tx = self.db.begin().await?;
        // Holding the account row makes the daily limit and `once` exact.
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let made = sqlx::query("SELECT id, item FROM core.review WHERE author_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(row) = made {
            return Ok((row.get("id"), row.get("item")));
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.review WHERE author_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= POSTS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough reviews for one day".into()));
        }
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO core.review (id, author_id, kind, item_name, place, item, entity_id, context, recommendation, dimensions, experience_date, title, body, stars, pros, cons,
                 price_hundredths, price_currency, anonymous, once)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, $13, $14, $15, $16, $17, $18, $19, $20)",
        )
        .bind(id)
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
        tx.commit().await?;
        Ok((id, item))
    }

    /// The writer changes their review, takes it down or puts it back. A hidden one stays hidden.
    /// The version being replaced is kept in `core.review_history` first, in the same transaction.
    /// Returns the address of the thing and the review's status.
    pub async fn change(&self, account: Uuid, change: ReviewChange) -> Result<(String, String)> {
        let mut tx = self.db.begin().await?;
        let sql = format!("SELECT {REVIEW} WHERE r.id = $2 AND r.author_id = $1 FOR UPDATE OF r");
        let row = sqlx::query(&sql)
            .bind(account)
            .bind(change.review_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(gone)?;
        let now = review(&row);
        let (before_hundredths, before_currency) = match &now.price {
            None => (None, None),
            Some(price) => (Some((price.amount * 100.0).round() as i64), Some(price.currency.clone())),
        };
        sqlx::query(
            "INSERT INTO core.review_history (id, review_id, author_id, kind, item_name, place, item, entity_id,
                 title, body, stars, pros, cons, price_hundredths, price_currency,
                 context, recommendation, dimensions, experience_date, anonymous, status)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::date, $20, $21)",
        )
        .bind(Uuid::new_v4())
        .bind(change.review_id)
        .bind(account)
        .bind(&now.kind)
        .bind(&now.item_name)
        .bind(&now.place)
        .bind(&now.item)
        .bind(now.entity_id)
        .bind(&now.title)
        .bind(&now.body)
        .bind(now.stars)
        .bind(&now.pros)
        .bind(&now.cons)
        .bind(before_hundredths)
        .bind(before_currency)
        .bind(sqlx::types::Json(&now.context))
        .bind(&now.recommendation)
        .bind(sqlx::types::Json(&now.dimensions))
        .bind(&now.experience_date)
        .bind(row.get::<bool, _>("anonymous"))
        .bind(&now.status)
        .execute(&mut *tx)
        .await?;
        let fields = Fields {
            kind: change.kind.unwrap_or(now.kind),
            item_name: change.item_name.unwrap_or(now.item_name),
            place: change.place.or(now.place),
            entity_id: change.entity_id,
            context: change.context.unwrap_or_else(|| serde_json::from_value(now.context).unwrap_or_default()),
            recommendation: change.recommendation.unwrap_or(now.recommendation),
            dimensions: change.dimensions.unwrap_or(now.dimensions),
            experience_date: change.experience_date.unwrap_or(now.experience_date),
            title: change.title.unwrap_or(now.title),
            body: change.body.unwrap_or(now.body),
            stars: change.stars.unwrap_or(now.stars),
            pros: change.pros.unwrap_or(now.pros),
            cons: change.cons.unwrap_or(now.cons),
            price: change.price.unwrap_or(now.price),
            anonymous: change.anonymous.unwrap_or_else(|| row.get("anonymous")),
        }
        .checked()?;
        let item = self.item_for(&fields).await?;
        let entity_id = self
            .entity_id_for(fields.entity_id, &fields.kind, &fields.item_name, fields.place.as_deref(), &item)
            .await?;
        // The status is worked out in the update itself, so a report landing meanwhile is not undone.
        let status: String = sqlx::query_scalar(
            "UPDATE core.review SET kind = $3, item_name = $4, place = $5, item = $6, entity_id = $7, context = $8, recommendation = $9, dimensions = $10, experience_date = $11::date, title = $12, body = $13, stars = $14,
                 pros = $15, cons = $16, price_hundredths = $17, price_currency = $18, anonymous = $19,
                 status = CASE
                     WHEN $20::boolean AND status = 'live' THEN 'archived'
                     WHEN NOT $20::boolean AND status = 'archived' THEN 'live'
                     ELSE status END,
                 updated_at = now()
             WHERE id = $1 AND author_id = $2 RETURNING status",
        )
        .bind(change.review_id)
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
        .bind(change.archived)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok((item, status))
    }

    /// A member reports someone else's live review, once. Enough different people hide it.
    pub async fn report(&self, account: Uuid, id: Uuid, reason: &str) -> Result<()> {
        let reason: String = reason.replace('\0', "").trim().chars().take(MAX_REASON).collect();
        let mut tx = self.db.begin().await?;
        // The review row is held, so two last reports cannot both miss the count.
        let row = sqlx::query("SELECT author_id, status FROM core.review WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(gone)?;
        let (author, status): (Uuid, String) = (row.get("author_id"), row.get("status"));
        if author == account {
            return Err(bad("You cannot report your own review"));
        }
        let mine: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.review_report WHERE review_id = $1 AND account_id = $2)")
            .bind(id)
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        // Reporting again is fine, even once the review is hidden.
        if mine {
            return Ok(());
        }
        if status != "live" {
            return Err(gone());
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.review_report WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= REPORTS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough reports for one day".into()));
        }
        sqlx::query("INSERT INTO core.review_report (review_id, account_id, reason) VALUES ($1, $2, $3)")
            .bind(id)
            .bind(account)
            .bind(reason)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE core.review r SET status = 'hidden', updated_at = now() WHERE r.id = $1 AND $2 <=
                 (SELECT count(*) FROM core.review_report f JOIN core.account a ON a.id = f.account_id AND a.active
                  WHERE f.review_id = r.id AND (r.reports_cleared_at IS NULL OR f.created_at > r.reports_cleared_at))",
        )
        .bind(id)
        .bind(REPORTS_TO_HIDE)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_address_whatever_the_capitals_and_accents() {
        // As NFKD leaves an accented "Cafe Sakura".
        let accented = "Cafe\u{301} Sakura";
        assert_eq!(item_of("food", accented, "Bangkok, Thailand").unwrap(), "food-cafe-sakura-bangkok-thailand");
        assert_eq!(
            item_of("food", "  CAFE   sakura ", "bangkok thailand"),
            item_of("food", accented, "Bangkok, Thailand")
        );
        assert_eq!(item_of("app", "!!!", ""), None);
        assert!(item_of("other", &"a".repeat(200), "").unwrap().len() <= MAX_LINE);
    }

    #[test]
    fn a_name_is_the_first_one_or_nobody() {
        assert_eq!(shown(Some("  Mya Win "), false), "Mya");
        assert_eq!(shown(Some("Mya"), true), "Anonymous");
        assert_eq!(shown(None, false), "Member");
    }
}
