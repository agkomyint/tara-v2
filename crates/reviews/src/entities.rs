//! Canonical entities: the things reviews are about.
//!
//! One entity per reviewed thing (NVIDIA the company, the H100, Jensen Huang,
//! a job posting). Reviews point at it via `core.review.entity_id`; the old
//! `item` slug keeps being written so existing pages keep working.
//! Names resolve: exact slug, then a known alias, then creation.
use serde::{Deserialize, Serialize};
use sqlx::{Row as _, postgres::PgRow};
use uuid::Uuid;

use super::{MAX_LINE, REVIEW, Review, Reviews, review};
use tara_db::{Error, Result, StatusCode, bad};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entity {
    pub id: Uuid,
    #[serde(rename = "type")]
    pub entity_type: String,
    pub name: String,
    pub slug: String,
    pub description: String,
    pub image_url: String,
    pub website: String,
    pub location: Option<String>,
    pub parent_entity_id: Option<Uuid>,
    pub status: String,
    pub review_count: i64,
    pub average: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelatedEntity {
    pub id: Uuid,
    #[serde(rename = "type")]
    pub entity_type: String,
    pub name: String,
    pub slug: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityPage {
    pub entity: Entity,
    pub reviews: Vec<Review>,
    pub related: Vec<RelatedEntity>,
}

fn entity(row: &PgRow) -> Entity {
    Entity {
        id: row.get("id"),
        entity_type: row.get("entity_type"),
        name: row.get("name"),
        slug: row.get("slug"),
        description: row.get("description"),
        image_url: row.get("image_url"),
        website: row.get("website"),
        location: row.get("location"),
        parent_entity_id: row.get("parent_entity_id"),
        status: row.get("status"),
        review_count: row.get("review_count"),
        average: row.get("average"),
    }
}

/// Live-review totals for one entity, as two columns to select.
const TOTALS: &str = "(SELECT count(*) FROM core.review r
     JOIN core.account a ON a.id = r.author_id AND a.active
     WHERE r.entity_id = e.id AND r.status = 'live') AS review_count,
    (SELECT coalesce(round(avg(r.stars), 1), 0)::float8 FROM core.review r
     JOIN core.account a ON a.id = r.author_id AND a.active
     WHERE r.entity_id = e.id AND r.status = 'live') AS average";

impl Reviews {
    /// The id to store on a review: an explicitly picked entity when it is
    /// still active, otherwise whatever `slug` already names, whatever alias
    /// of the same type names, otherwise a newly created entity.
    pub async fn entity_id_for(&self, explicit: Option<Uuid>, kind: &str, item_name: &str, place: Option<&str>, slug: &str) -> Result<Uuid> {
        if let Some(id) = explicit {
            let live: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.entity WHERE id = $1 AND status = 'active')")
                .bind(id)
                .fetch_one(&self.db)
                .await?;
            if !live {
                return Err(bad("That page is closed to new reviews"));
            }
            return Ok(id);
        }
        if let Some(row) = sqlx::query("SELECT id FROM core.entity WHERE slug = $1")
            .bind(slug)
            .fetch_optional(&self.db)
            .await?
        {
            return Ok(row.get("id"));
        }
        let name: String = item_name.trim().to_owned();
        if let Some(row) = sqlx::query(
            "SELECT e.id FROM core.entity_alias a
              JOIN core.entity e ON e.id = a.entity_id
              WHERE e.entity_type = $1 AND lower(a.alias) = lower($2) AND e.status = 'active'
              ORDER BY e.created_at LIMIT 1",
        )
        .bind(kind)
        .bind(&name)
        .fetch_optional(&self.db)
        .await?
        {
            return Ok(row.get("id"));
        }
        let id = Uuid::new_v4();
        let location = place.map(str::trim).filter(|place| !place.is_empty());
        sqlx::query(
            "INSERT INTO core.entity (id, entity_type, name, slug, location)
              VALUES ($1, $2, $3, $4, $5) ON CONFLICT (slug) DO NOTHING",
        )
        .bind(id)
        .bind(kind)
        .bind(&name)
        .bind(slug)
        .bind(location)
        .execute(&self.db)
        .await?;
        sqlx::query("INSERT INTO core.entity_alias (entity_id, alias) VALUES ($1, lower($2)) ON CONFLICT DO NOTHING")
            .bind(id)
            .bind(&name)
            .execute(&self.db)
            .await?;
        let row = sqlx::query("SELECT id FROM core.entity WHERE slug = $1").bind(slug).fetch_one(&self.db).await?;
        Ok(row.get("id"))
    }

    /// Search canonical entities by name, description, type or alias.
    pub async fn search_entities(&self, query: &str, of_type: Option<&str>, limit: Option<i64>) -> Result<Vec<Entity>> {
        if query.contains('\0') {
            return Err(bad("That cannot be searched for"));
        }
        let words: Vec<String> = query.split_whitespace().take(8).map(str::to_lowercase).collect();
        let of_type = of_type.map(super::kind).transpose()?;
        let rows = sqlx::query(&format!(
            "SELECT e.id, e.entity_type, e.name, e.slug, e.description, e.image_url, e.website,
                    e.location, e.parent_entity_id, e.status, {TOTALS}
              FROM core.entity e
              WHERE e.status = 'active' AND ($2::text IS NULL OR e.entity_type = $2)
                AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) word
                  WHERE strpos(lower(e.name || ' ' || e.description || ' ' || e.entity_type ||
                    coalesce((SELECT ' ' || string_agg(a.alias, ' ') FROM core.entity_alias a
                      WHERE a.entity_id = e.id), '')), word) = 0)
              ORDER BY (lower(e.name) = lower($1)) DESC, e.created_at DESC LIMIT $4"
        ))
        .bind(query)
        .bind(of_type)
        .bind(words)
        .bind(limit.unwrap_or(20).clamp(1, 50))
        .fetch_all(&self.db)
        .await?;
        Ok(rows.iter().map(entity).collect())
    }

    /// One entity with its live reviews and related entities (parent, children, siblings).
    pub async fn read_entity(&self, reader: Uuid, id: Option<Uuid>, slug: Option<&str>) -> Result<EntityPage> {
        if slug.is_some_and(|slug| slug.contains('\0')) {
            return Err(bad("Nothing is reviewed there"));
        }
        let row = sqlx::query(&format!(
            "SELECT e.id, e.entity_type, e.name, e.slug, e.description, e.image_url, e.website,
                    e.location, e.parent_entity_id, e.status, {TOTALS}
              FROM core.entity e WHERE ($1::uuid IS NULL OR e.id = $1)
                AND ($2::text IS NULL OR e.slug = $2)"
        ))
        .bind(id)
        .bind(slug)
        .fetch_optional(&self.db)
        .await?
        .filter(|_row| id.is_some() || slug.is_some_and(|slug| !slug.is_empty()))
        .ok_or_else(|| tara_db::Error(tara_db::StatusCode::NOT_FOUND, "No such page".into()))?;
        let about = entity(&row);
        let sql = format!(
            "SELECT {REVIEW} WHERE r.entity_id = $2 AND r.status = 'live'
              ORDER BY r.created_at DESC, r.id LIMIT 60"
        );
        let reviews: Vec<Review> = sqlx::query(&sql)
            .bind(reader)
            .bind(about.id)
            .fetch_all(&self.db)
            .await?
            .iter()
            .map(review)
            .collect();
        let related: Vec<RelatedEntity> = sqlx::query(
            "SELECT e.id, e.entity_type, e.name, e.slug FROM core.entity e
              WHERE e.status = 'active' AND e.id <> $1
                AND (e.id = $2 OR e.parent_entity_id = $1 OR ($2 IS NOT NULL AND e.parent_entity_id = $2))
              ORDER BY e.created_at DESC LIMIT 10",
        )
        .bind(about.id)
        .bind(about.parent_entity_id)
        .fetch_all(&self.db)
        .await?
        .iter()
        .map(|row| RelatedEntity {
            id: row.get("id"),
            entity_type: row.get("entity_type"),
            name: row.get("name"),
            slug: row.get("slug"),
        })
        .collect();
        Ok(EntityPage {
            entity: about,
            reviews,
            related,
        })
    }
}

/// What a page's public info may be set to. `None` leaves a field alone;
/// an empty description, website or image clears it; an empty location clears it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateEntity {
    pub id: Uuid,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub website: Option<String>,
    #[serde(default)]
    pub image_url: Option<String>,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default, deserialize_with = "super::given")]
    pub parent_entity_id: Option<Option<Uuid>>,
}

/// A full http(s) address, or empty to clear.
fn url(value: &str) -> Result<String> {
    let value = value.trim();
    if value.contains('\0') || value.chars().count() > 500 || !(value.starts_with("https://") || value.starts_with("http://")) {
        return Err(bad("Give a full http(s) address, or empty to clear it"));
    }
    Ok(value.to_owned())
}

async fn parent_of(db: &sqlx::PgPool, id: Uuid) -> Result<Option<Uuid>> {
    Ok(sqlx::query_scalar("SELECT parent_entity_id FROM core.entity WHERE id = $1")
        .bind(id)
        .fetch_optional(db)
        .await?
        .unwrap_or(None))
}

impl Reviews {
    /// One entity with totals, or NOT_FOUND.
    async fn fetch_entity(&self, id: Uuid) -> Result<Entity> {
        let row = sqlx::query(&format!(
            "SELECT e.id, e.entity_type, e.name, e.slug, e.description, e.image_url, e.website,
                    e.location, e.parent_entity_id, e.status, {TOTALS}
              FROM core.entity e WHERE e.id = $1"
        ))
        .bind(id)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such page".into()))?;
        Ok(entity(&row))
    }

    /// Fills in a page's public info: description, website, image, location, parent.
    /// Anyone signed in may fix public facts; contact details (phone, email, street)
    /// have no field on purpose, and person pages refuse locations.
    pub async fn update_entity(&self, input: UpdateEntity) -> Result<Entity> {
        let row = sqlx::query(
            "SELECT entity_type, description, website, image_url, location, parent_entity_id
              FROM core.entity WHERE id = $1",
        )
        .bind(input.id)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such page".into()))?;
        let entity_type: String = row.get("entity_type");
        if entity_type == "person" && input.location.as_ref().is_some_and(|place| !place.trim().is_empty()) {
            return Err(bad("Locations are for places and companies, not people"));
        }
        let text_or_keep = |value: Option<String>, max: usize| -> Result<Option<String>> {
            match value {
                None => Ok(row.get("description")),
                Some(value) => {
                    let value = value.trim();
                    if value.contains('\0') || value.chars().count() > max {
                        return Err(bad("That writing is too long, or empty to clear it"));
                    }
                    Ok(Some(value.to_owned()))
                }
            }
        };
        // description/website/image_url are NOT NULL: empty clears to "".
        let description = text_or_keep(input.description, 2000)?.unwrap_or_default();
        let website = match input.website {
            None => row.get("website"),
            Some(value) if value.trim().is_empty() => String::new(),
            Some(value) => url(&value)?,
        };
        let image_url = match input.image_url {
            None => row.get("image_url"),
            Some(value) if value.trim().is_empty() => String::new(),
            Some(value) => url(&value)?,
        };
        let location: Option<String> = match input.location {
            None => row.get("location"),
            Some(place) => {
                let place = place.trim();
                if place.is_empty() {
                    None
                } else {
                    if place.contains('\0') || place.chars().count() > MAX_LINE {
                        return Err(bad("A location is at most 120 characters"));
                    }
                    Some(place.to_owned())
                }
            }
        };
        let current_parent: Option<Uuid> = row.get("parent_entity_id");
        let parent = input.parent_entity_id.unwrap_or(current_parent);
        if let Some(parent) = parent {
            if parent == input.id {
                return Err(bad("A page cannot sit inside itself"));
            }
            let live: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.entity WHERE id = $1 AND status = 'active')")
                .bind(parent)
                .fetch_one(&self.db)
                .await?;
            if !live {
                return Err(bad("That parent page is closed or gone"));
            }
            let mut seen = 0;
            let mut at = Some(parent);
            while let Some(page) = at {
                if page == input.id {
                    return Err(bad("That would loop the pages"));
                }
                seen += 1;
                if seen > 20 {
                    return Err(bad("That parent chain is too deep"));
                }
                at = parent_of(&self.db, page).await?;
            }
        }
        sqlx::query(
            "UPDATE core.entity SET description = $2, website = $3, image_url = $4, location = $5,
                  parent_entity_id = $6, updated_at = now() WHERE id = $1",
        )
        .bind(input.id)
        .bind(description)
        .bind(website)
        .bind(image_url)
        .bind(location)
        .bind(parent)
        .execute(&self.db)
        .await?;
        self.fetch_entity(input.id).await
    }
}
