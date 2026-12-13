//! The ASEAN crafts archive: 80 traditional crafts of 11 countries, each with Wikimedia Commons pictures (and their
//! credit) and ranked sources with a short extract. It is a read-only SQLite file built once
//! (`data/build.ts`) and shipped inside the core's binary; nobody writes to it, so it needs no yes and no account
//! of its own. Pictures are not kept here: each points at its Commons page and file.
mod tools;

use std::path::PathBuf;

use serde_json::{Value, json};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use sqlx::{QueryBuilder, Row, Sqlite};
use tara_db::{Error, Result, StatusCode, bad};

pub use tools::Spec;

/// The archive, as built by `data/build.ts`.
const ARCHIVE: &[u8] = include_bytes!("../data/crafts.sqlite");

/// What a craft that may be sacred or restricted carries wherever it is shown.
pub const SENSITIVE: &str = "This craft may be sacred or culturally restricted: check with its community before publishing pictures or details of it.";

#[derive(Clone)]
pub struct Crafts {
    db: Option<SqlitePool>,
}

impl Crafts {
    /// Opens the shipped archive. If it cannot be opened the app stays listed and its calls answer 503.
    pub fn open() -> Self {
        match open() {
            Ok(db) => Self { db: Some(db) },
            Err(error) => {
                tracing::error!(%error, "the crafts archive cannot be opened");
                Self { db: None }
            }
        }
    }

    /// Listed, with every call answering 503: for tests that do not read the archive.
    pub fn off() -> Self {
        Self { db: None }
    }

    fn db(&self) -> Result<&SqlitePool> {
        self.db
            .as_ref()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "The crafts archive is not available".into()))
    }

    /// Each country with how many crafts it has.
    pub async fn countries(&self) -> Result<Value> {
        let rows = sqlx::query("SELECT country, count(*) AS crafts FROM craft GROUP BY country ORDER BY crafts DESC, country")
            .fetch_all(self.db()?)
            .await?;
        let countries: Vec<Value> = rows
            .iter()
            .map(|row| json!({"country": row.get::<String, _>("country"), "crafts": row.get::<i64, _>("crafts")}))
            .collect();
        Ok(json!({"countries": countries}))
    }

    /// Crafts where every word is in the name, the country, or a picture's title or description.
    pub async fn search(&self, query: &str, country: Option<&str>, limit: i64, offset: i64) -> Result<Value> {
        let words: Vec<String> = query.split_whitespace().take(10).map(like).collect();
        let filter = |builder: &mut QueryBuilder<Sqlite>| {
            builder.push(" FROM craft c WHERE 1 = 1");
            if let Some(country) = country.filter(|country| !country.is_empty()) {
                builder.push(" AND c.country = ").push_bind(country.to_owned());
            }
            for word in &words {
                builder
                    .push(" AND (c.name LIKE ")
                    .push_bind(word.clone())
                    .push(" ESCAPE '\\' OR c.country LIKE ")
                    .push_bind(word.clone())
                    .push(" ESCAPE '\\' OR EXISTS (SELECT 1 FROM image i WHERE i.craft = c.id AND (i.title LIKE ")
                    .push_bind(word.clone())
                    .push(" ESCAPE '\\' OR i.description LIKE ")
                    .push_bind(word.clone())
                    .push(" ESCAPE '\\')))");
            }
        };
        let db = self.db()?;
        let mut count = QueryBuilder::new("SELECT count(*)");
        filter(&mut count);
        let total: i64 = count.build_query_scalar().fetch_one(db).await?;
        let mut list = QueryBuilder::new(
            "SELECT c.id, c.name, c.country, c.sensitive, \
             (SELECT count(*) FROM image i WHERE i.craft = c.id) AS pictures, \
             (SELECT count(*) FROM source s WHERE s.craft = c.id) AS sources, \
             (SELECT picture FROM image i WHERE i.craft = c.id ORDER BY position LIMIT 1) AS picture",
        );
        filter(&mut list);
        list.push(" ORDER BY c.country, c.name LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset);
        let rows = list.build().fetch_all(db).await?;
        let crafts: Vec<Value> = rows
            .iter()
            .map(|row| {
                let sensitive = row.get::<i64, _>("sensitive") != 0;
                json!({
                    "id": row.get::<String, _>("id"),
                    "name": row.get::<String, _>("name"),
                    "country": row.get::<String, _>("country"),
                    "sensitive": sensitive,
                    "pictures": row.get::<i64, _>("pictures"),
                    "sources": row.get::<i64, _>("sources"),
                    "picture": row.get::<Option<String>, _>("picture"),
                })
            })
            .collect();
        Ok(json!({"total": total, "crafts": crafts}))
    }

    /// One craft with all its pictures and sources.
    pub async fn read(&self, id: &str) -> Result<Value> {
        if !craft_id(id) {
            return Err(bad("A craft id looks like th-benjarong"));
        }
        let db = self.db()?;
        let craft = sqlx::query("SELECT id, name, country, sensitive FROM craft WHERE id = ?")
            .bind(id)
            .fetch_optional(db)
            .await?
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such craft".into()))?;
        let pictures: Vec<Value> =
            sqlx::query("SELECT title, author, license, license_url, page, picture, description FROM image WHERE craft = ? ORDER BY position")
                .bind(id)
                .fetch_all(db)
                .await?
                .iter()
                .map(|row| {
                    json!({
                        "title": row.get::<String, _>("title"),
                        "author": row.get::<String, _>("author"),
                        "license": row.get::<String, _>("license"),
                        "license_url": row.get::<String, _>("license_url"),
                        "page": row.get::<String, _>("page"),
                        "picture": row.get::<String, _>("picture"),
                        "description": row.get::<String, _>("description"),
                    })
                })
                .collect();
        let sources: Vec<Value> = sqlx::query("SELECT url, title, score, snippet, tier FROM source WHERE craft = ? ORDER BY position")
            .bind(id)
            .fetch_all(db)
            .await?
            .iter()
            .map(|row| {
                json!({
                    "url": row.get::<String, _>("url"),
                    "title": row.get::<String, _>("title"),
                    "score": row.get::<f64, _>("score"),
                    "snippet": row.get::<String, _>("snippet"),
                    "tier": row.get::<i64, _>("tier"),
                })
            })
            .collect();
        let sensitive = craft.get::<i64, _>("sensitive") != 0;
        Ok(json!({
            "id": craft.get::<String, _>("id"),
            "name": craft.get::<String, _>("name"),
            "country": craft.get::<String, _>("country"),
            "sensitive": sensitive,
            "note": if sensitive { Some(SENSITIVE) } else { None },
            "pictures": pictures,
            "sources": sources,
        }))
    }
}

/// `th-benjarong`: a country's two letters, then the craft.
fn craft_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (4..=43).contains(&bytes.len())
        && bytes[..2].iter().all(u8::is_ascii_lowercase)
        && bytes[2] == b'-'
        && bytes[3..]
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || *byte == b'-')
}

/// A word as a LIKE pattern that matches it anywhere, with `%` and `_` taken literally.
fn like(word: &str) -> String {
    let escaped = word.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    format!("%{escaped}%")
}

/// SQLite reads files, not bytes, so the archive is written once to the temp folder under a name that changes
/// with its contents, and opened read-only and immutable. Two copies of the core on one machine share it.
fn open() -> std::result::Result<SqlitePool, Box<dyn std::error::Error + Send + Sync>> {
    let path = std::env::temp_dir().join(format!("tara-crafts-{:016x}.sqlite", fingerprint(ARCHIVE)));
    if std::fs::metadata(&path).map(|found| found.len()).ok() != Some(ARCHIVE.len() as u64) {
        let partial: PathBuf = path.with_extension(format!("{}.part", std::process::id()));
        std::fs::write(&partial, ARCHIVE)?;
        if let Err(error) = std::fs::rename(&partial, &path) {
            let _ = std::fs::remove_file(&partial);
            // Another copy may have put it there first.
            if std::fs::metadata(&path).map(|found| found.len()).ok() != Some(ARCHIVE.len() as u64) {
                return Err(error.into());
            }
        }
    }
    let options = SqliteConnectOptions::new().filename(&path).read_only(true).immutable(true);
    Ok(SqlitePoolOptions::new().max_connections(4).connect_lazy_with(options))
}

/// FNV-1a: enough to tell one build of the archive from another.
fn fingerprint(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .fold(0xcbf2_9ce4_8422_2325, |hash, byte| (hash ^ u64::from(*byte)).wrapping_mul(0x0100_0000_01b3))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_patterns() {
        assert!(craft_id("th-benjarong"));
        assert!(craft_id("bn-tenun"));
        assert!(!craft_id("TH-x"));
        assert!(!craft_id("th-"));
        assert!(!craft_id("../etc"));
        assert!(!craft_id("th-a b"));
        assert_eq!(like("50%_off"), "%50\\%\\_off%");
    }

    #[tokio::test]
    async fn reads_the_shipped_archive() {
        let crafts = Crafts::open();
        let countries = crafts.countries().await.unwrap();
        assert_eq!(countries["countries"].as_array().unwrap().len(), 11);

        let all = crafts.search("", None, 100, 0).await.unwrap();
        assert_eq!(all["total"], 80);

        let thai = crafts.search("", Some("Thailand"), 5, 0).await.unwrap();
        assert_eq!(thai["total"], 11);
        assert_eq!(thai["crafts"].as_array().unwrap().len(), 5);

        let woven = crafts.search("woven brunei", None, 20, 0).await.unwrap();
        assert!(woven["crafts"].as_array().unwrap().iter().any(|craft| craft["id"] == "bn-tenun"));
        let nothing = crafts.search("%", None, 20, 0).await.unwrap();
        assert_eq!(nothing["total"], 0);

        let one = crafts.read("bn-tenun").await.unwrap();
        assert_eq!(one["country"], "Brunei");
        let picture = &one["pictures"][0];
        assert!(picture["page"].as_str().unwrap().starts_with("https://commons.wikimedia.org/wiki/File:"));
        assert!(!picture["license"].as_str().unwrap().is_empty());
        assert!(!one["sources"].as_array().unwrap().is_empty());

        assert_eq!(crafts.read("xx-none").await.unwrap_err().0, StatusCode::NOT_FOUND);
        assert_eq!(crafts.read("../x").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    }
}
