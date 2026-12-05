//! Reviews: what members wrote about hotels, food, products, places and the like. This crate owns `core.review` and
//! `core.review_report`. Every member reads live reviews; only the writer changes one; nothing is deleted. A reader
//! sees a first name or "Anonymous", never who the writer is.
#![forbid(unsafe_code)]

mod tools;

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use tools::Spec;

pub const KINDS: [&str; 7] = ["hotel", "food", "product", "place", "service", "app", "other"];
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
}

fn given<'de, D: serde::Deserializer<'de>>(from: D) -> std::result::Result<Option<Option<Price>>, D::Error> {
    Option::deserialize(from).map(Some)
}

/// What is written, once it has been checked.
struct Fields {
    kind: String,
    item_name: String,
    place: Option<String>,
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
            kind: kind(&self.kind)?.to_owned(),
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
        })
    }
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

fn kind(value: &str) -> Result<&str> {
    KINDS
        .contains(&value)
        .then_some(value)
        .ok_or_else(|| bad("That is not a kind of thing to review"))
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
const REVIEW: &str = "r.id, r.kind, r.item_name, r.place, r.item, r.title, r.body, r.stars, r.pros, r.cons,
     r.price_hundredths, r.price_currency, r.anonymous, r.status, r.author_id = $1 AS mine, u.name, u.image,
     to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created
     FROM core.review r
     JOIN core.account a ON a.id = r.author_id AND a.active
     LEFT JOIN public.\"user\" u ON u.id = r.author_id";

fn review(row: &PgRow) -> Review {
    let anonymous: bool = row.get("anonymous");
    let name: Option<String> = row.get("name");
    let hundredths: Option<i64> = row.get("price_hundredths");
    let currency: Option<String> = row.get("price_currency");
    Review {
        id: row.get("id"),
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

    /// Everything the writer posted, taken-down and hidden ones included.
    pub async fn mine(&self, account: Uuid) -> Result<Vec<Review>> {
        let sql = format!("SELECT {REVIEW} WHERE r.author_id = $1 ORDER BY r.created_at DESC, r.id LIMIT 200");
        Ok(sqlx::query(&sql).bind(account).fetch_all(&self.db).await?.iter().map(review).collect())
    }

    /// Posts a review, once per `once`. Returns its id and the address of the thing.
    pub async fn post(&self, account: Uuid, new: NewReview, once: &str) -> Result<(Uuid, String)> {
        let fields = Fields {
            kind: new.kind,
            item_name: new.item_name,
            place: new.place,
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
            "INSERT INTO core.review (id, author_id, kind, item_name, place, item, title, body, stars, pros, cons,
                 price_hundredths, price_currency, anonymous, once)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
        )
        .bind(id)
        .bind(account)
        .bind(&fields.kind)
        .bind(&fields.item_name)
        .bind(&fields.place)
        .bind(&item)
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
    /// Returns the address of the thing and the review's status.
    pub async fn change(&self, account: Uuid, change: ReviewChange) -> Result<(String, String)> {
        let sql = format!("SELECT {REVIEW} WHERE r.id = $2 AND r.author_id = $1");
        let row = sqlx::query(&sql)
            .bind(account)
            .bind(change.review_id)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(gone)?;
        let now = review(&row);
        let fields = Fields {
            kind: change.kind.unwrap_or(now.kind),
            item_name: change.item_name.unwrap_or(now.item_name),
            place: change.place.or(now.place),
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
        // The status is worked out in the update itself, so a report landing meanwhile is not undone.
        let status: String = sqlx::query_scalar(
            "UPDATE core.review SET kind = $3, item_name = $4, place = $5, item = $6, title = $7, body = $8, stars = $9,
                 pros = $10, cons = $11, price_hundredths = $12, price_currency = $13, anonymous = $14,
                 status = CASE
                     WHEN $15::boolean AND status = 'live' THEN 'archived'
                     WHEN NOT $15::boolean AND status = 'archived' THEN 'live'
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
        .bind(&fields.title)
        .bind(&fields.body)
        .bind(fields.stars)
        .bind(&fields.pros)
        .bind(&fields.cons)
        .bind(fields.hundredths())
        .bind(fields.currency())
        .bind(fields.anonymous)
        .bind(change.archived)
        .fetch_one(&self.db)
        .await?;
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
