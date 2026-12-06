//! What a person says about themselves for matching, and what the queue and the round know about them.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{Row as _, postgres::PgRow, types::Json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{Gather, matching, rules};

pub const MAX_TEXT: usize = 300;
pub const MAX_SLOTS: usize = 21;
pub const MAX_TAGS: usize = 8;
pub const MAX_PER_WEEK: i32 = 3;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub opted_in: bool,
    pub working_on: String,
    pub can_help: String,
    pub looking_for: String,
    pub languages: Vec<String>,
    pub timezone: String,
    pub availability: Vec<matching::Slot>,
    pub per_week: i32,
    /// `pair`, `group` or `any`.
    pub group_preference: String,
    pub offers: Vec<String>,
    pub needs: Vec<String>,
    pub topics: Vec<String>,
    pub industry: Option<String>,
}

impl Default for Profile {
    fn default() -> Self {
        Self {
            opted_in: false,
            working_on: String::new(),
            can_help: String::new(),
            looking_for: String::new(),
            languages: Vec::new(),
            timezone: "UTC".into(),
            availability: Vec::new(),
            per_week: 1,
            group_preference: "any".into(),
            offers: Vec::new(),
            needs: Vec::new(),
            topics: Vec::new(),
            industry: None,
        }
    }
}

/// What to change; anything left out stays.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProfileChange {
    pub opted_in: Option<bool>,
    pub working_on: Option<String>,
    pub can_help: Option<String>,
    pub looking_for: Option<String>,
    pub languages: Option<Vec<String>>,
    pub timezone: Option<String>,
    pub availability: Option<Vec<matching::Slot>>,
    pub per_week: Option<i32>,
    pub group_preference: Option<String>,
    pub offers: Option<Vec<String>>,
    pub needs: Option<Vec<String>>,
    pub topics: Option<Vec<String>>,
    pub industry: Option<String>,
}

/// The matching words of a row, empty when the person has no profile.
pub(crate) fn about(row: &PgRow) -> matching::About {
    let text = |name: &str| row.get::<Option<String>, _>(name).unwrap_or_default();
    let list = |name: &str| row.get::<Option<Vec<String>>, _>(name).unwrap_or_default();
    matching::About {
        working_on: text("working_on"),
        can_help: text("can_help"),
        looking_for: text("looking_for"),
        offers: list("offers"),
        needs: list("needs"),
        topics: list("topics"),
        industry: row.get("industry"),
    }
}

pub(crate) const ABOUT: &str = "p.working_on, p.can_help, p.looking_for, p.offers, p.needs, p.topics, p.industry";

/// Lower-cased, without repeats or blanks.
pub(crate) fn words(values: &[String], most: usize, longest: usize) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for value in values {
        let value: String = value.trim().to_lowercase().chars().take(longest).collect();
        if !value.is_empty() && !kept.contains(&value) && kept.len() < most {
            kept.push(value);
        }
    }
    kept
}

fn text(value: String) -> Result<String> {
    let value = value.trim().to_string();
    if value.chars().count() > MAX_TEXT {
        return Err(bad("Keep each answer under 300 characters"));
    }
    Ok(value)
}

impl Gather {
    pub async fn profile(&self, account: Uuid) -> Result<Profile> {
        let row = sqlx::query("SELECT * FROM core.gather_profile WHERE account_id = $1")
            .bind(account)
            .fetch_optional(&self.db)
            .await?;
        Ok(match row {
            None => Profile::default(),
            Some(row) => Profile {
                opted_in: row.get("opted_in"),
                working_on: row.get("working_on"),
                can_help: row.get("can_help"),
                looking_for: row.get("looking_for"),
                languages: row.get("languages"),
                timezone: row.get("timezone"),
                availability: row.get::<Json<Vec<matching::Slot>>, _>("availability").0,
                per_week: row.get("per_week"),
                group_preference: row.get("group_preference"),
                offers: row.get("offers"),
                needs: row.get("needs"),
                topics: row.get("topics"),
                industry: row.get("industry"),
            },
        })
    }

    /// The profile and how many people are open to being matched.
    pub async fn profile_view(&self, account: Uuid) -> Result<Value> {
        let open: i64 =
            sqlx::query_scalar("SELECT count(*) FROM core.gather_profile p JOIN core.account a ON a.id = p.account_id WHERE p.opted_in AND a.active")
                .fetch_one(&self.db)
                .await?;
        Ok(json!({"profile": self.profile(account).await?, "openToMeet": open}))
    }

    pub async fn save_profile(&self, account: Uuid, change: ProfileChange) -> Result<Profile> {
        let mut profile = self.profile(account).await?;
        let before = (profile.working_on.clone(), profile.can_help.clone(), profile.looking_for.clone());
        if let Some(value) = change.opted_in {
            profile.opted_in = value;
        }
        if let Some(value) = change.working_on {
            profile.working_on = text(value)?;
        }
        if let Some(value) = change.can_help {
            profile.can_help = text(value)?;
        }
        if let Some(value) = change.looking_for {
            profile.looking_for = text(value)?;
        }
        if let Some(value) = change.languages {
            if value.len() > rules::MAX_LANGUAGES {
                return Err(bad("Say at most six languages"));
            }
            profile.languages = words(&value, rules::MAX_LANGUAGES, 40);
        }
        if let Some(value) = change.timezone {
            let known: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = $1)")
                .bind(&value)
                .fetch_one(&self.db)
                .await?;
            if !known {
                return Err(bad("That time zone is not one I know, such as Asia/Yangon"));
            }
            profile.timezone = value;
        }
        if let Some(value) = change.availability {
            let sound = value
                .iter()
                .all(|slot| slot.day <= 6 && matches!((matching::clock(&slot.start), matching::clock(&slot.end)), (Some(from), Some(to)) if from < to));
            if value.len() > MAX_SLOTS || !sound {
                return Err(bad("Times need a day 0 to 6 and a start before its end, as HH:MM"));
            }
            profile.availability = value;
        }
        if let Some(value) = change.per_week {
            if !(1..=MAX_PER_WEEK).contains(&value) {
                return Err(bad("One to three meetings a week"));
            }
            profile.per_week = value;
        }
        if let Some(value) = change.group_preference {
            if !["pair", "group", "any"].contains(&value.as_str()) {
                return Err(bad("Choose pair, group or any"));
            }
            profile.group_preference = value;
        }
        // Tags describe the sentences: new sentences without new tags drop the old ones.
        if before != (profile.working_on.clone(), profile.can_help.clone(), profile.looking_for.clone()) {
            (profile.offers, profile.needs, profile.topics, profile.industry) = Default::default();
        }
        if let Some(value) = change.offers {
            profile.offers = words(&value, MAX_TAGS, 40);
        }
        if let Some(value) = change.needs {
            profile.needs = words(&value, MAX_TAGS, 40);
        }
        if let Some(value) = change.topics {
            profile.topics = words(&value, MAX_TAGS, 40);
        }
        if let Some(value) = change.industry {
            profile.industry = words(&[value], 1, 40).pop();
        }
        if profile.opted_in
            && (profile.looking_for.is_empty() || profile.can_help.is_empty() || profile.languages.is_empty() || profile.availability.is_empty())
        {
            return Err(bad(
                "To be matched, say what you are looking for, what you can help with, a language and at least one free time",
            ));
        }
        sqlx::query(
            "INSERT INTO core.gather_profile (account_id, opted_in, working_on, can_help, looking_for, languages, timezone,
                 availability, per_week, group_preference, offers, needs, topics, industry)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
             ON CONFLICT (account_id) DO UPDATE SET opted_in = $2, working_on = $3, can_help = $4, looking_for = $5,
                 languages = $6, timezone = $7, availability = $8, per_week = $9, group_preference = $10, offers = $11,
                 needs = $12, topics = $13, industry = $14, updated_at = now()",
        )
        .bind(account)
        .bind(profile.opted_in)
        .bind(&profile.working_on)
        .bind(&profile.can_help)
        .bind(&profile.looking_for)
        .bind(&profile.languages)
        .bind(&profile.timezone)
        .bind(Json(&profile.availability))
        .bind(profile.per_week)
        .bind(&profile.group_preference)
        .bind(&profile.offers)
        .bind(&profile.needs)
        .bind(&profile.topics)
        .bind(&profile.industry)
        .execute(&self.db)
        .await?;
        Ok(profile)
    }
}
