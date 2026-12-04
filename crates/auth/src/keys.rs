//! API keys (from akmrouter): only a hash is stored, the key itself is shown once.
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{KEY_PREFIX, User, Via, unauthorized};

const MAX_KEYS: i64 = 50;
/// A key revoked on another copy of the core stops working there within this time.
const CACHE_TTL: Duration = Duration::from_secs(30);
const REJECTED_TTL: Duration = Duration::from_secs(60);
const CACHE_MAX: usize = 4096;
/// New bad keys looked up per minute. Past it, guessing floods stop reaching the database.
const MISS_BUDGET: usize = 600;

#[derive(Default)]
pub(crate) struct Cache(Mutex<Entries>);

#[derive(Default)]
struct Entries {
    good: HashMap<String, (User, Instant)>,
    bad: HashMap<String, Instant>,
    misses: Vec<Instant>,
}

fn hash(secret: &str) -> String {
    format!("{:x}", Sha256::digest(secret.as_bytes()))
}

impl Cache {
    fn entries(&self) -> std::sync::MutexGuard<'_, Entries> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) async fn check(&self, db: &PgPool, secret: &str) -> Result<User> {
        let key = hash(secret);
        {
            let mut entries = self.entries();
            if let Some((user, at)) = entries.good.get(&key)
                && at.elapsed() < CACHE_TTL
            {
                return Ok(user.clone());
            }
            if entries.bad.get(&key).is_some_and(|at| at.elapsed() < REJECTED_TTL) {
                return Err(unauthorized());
            }
            entries.misses.retain(|at| at.elapsed() < Duration::from_secs(60));
            if entries.misses.len() >= MISS_BUDGET {
                return Err(Error(StatusCode::TOO_MANY_REQUESTS, "Too many invalid API keys; try again shortly".into()));
            }
        }
        let row = sqlx::query(
            "SELECT a.id, a.role FROM core.account a JOIN core.api_key k ON k.account_id = a.id
             WHERE k.token_hash = $1 AND k.revoked_at IS NULL AND a.active",
        )
        .bind(&key)
        .fetch_optional(db)
        .await?;
        let mut entries = self.entries();
        let Some(row) = row else {
            if entries.bad.len() >= CACHE_MAX {
                entries.bad.clear();
            }
            entries.bad.insert(key, Instant::now());
            entries.misses.push(Instant::now());
            return Err(unauthorized());
        };
        let user = User {
            id: row.get("id"),
            role: row.get("role"),
            via: Via::Key,
        };
        if entries.good.len() >= CACHE_MAX {
            entries.good.clear();
        }
        entries.good.insert(key, (user.clone(), Instant::now()));
        Ok(user)
    }

    fn forget(&self) {
        let mut entries = self.entries();
        entries.good.clear();
        entries.bad.clear();
    }
}

#[derive(Serialize)]
pub struct ApiKey {
    pub id: Uuid,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
}

#[derive(Serialize)]
pub struct NewApiKey {
    pub id: Uuid,
    pub name: String,
    pub prefix: String,
    /// Shown this once.
    pub key: String,
}

pub async fn add_key(auth: &crate::Auth, account: Uuid, name: &str) -> Result<NewApiKey> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(bad("Give the key a name of 1 to 100 characters"));
    }
    let mut tx = auth.db.begin().await?;
    // Lock the account so parallel requests cannot pass the limit together.
    sqlx::query("SELECT id FROM core.account WHERE id = $1 FOR UPDATE")
        .bind(account)
        .execute(&mut *tx)
        .await?;
    let held: i64 = sqlx::query_scalar("SELECT count(*) FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL")
        .bind(account)
        .fetch_one(&mut *tx)
        .await?;
    if held >= MAX_KEYS {
        return Err(bad("You have 50 keys already; revoke one first"));
    }
    let secret = format!("{KEY_PREFIX}{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let prefix = secret[..13].to_string();
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.api_key (id, account_id, name, prefix, token_hash) VALUES ($1, $2, $3, $4, $5)")
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(&prefix)
        .bind(hash(&secret))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(NewApiKey {
        id,
        name: name.into(),
        prefix,
        key: secret,
    })
}

pub async fn list_keys(auth: &crate::Auth, account: Uuid) -> Result<Vec<ApiKey>> {
    let rows = sqlx::query(
        "SELECT id, name, prefix, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL ORDER BY api_key.created_at DESC",
    )
    .bind(account)
    .fetch_all(&auth.db)
    .await?;
    Ok(rows
        .iter()
        .map(|row| ApiKey {
            id: row.get("id"),
            name: row.get("name"),
            prefix: row.get("prefix"),
            created_at: row.get("created_at"),
        })
        .collect())
}

/// Revoked keys are kept, so old request records still point at something.
pub async fn revoke_key(auth: &crate::Auth, account: Uuid, id: Uuid) -> Result<()> {
    let revoked = sqlx::query("UPDATE core.api_key SET revoked_at = now() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL")
        .bind(id)
        .bind(account)
        .execute(&auth.db)
        .await?
        .rows_affected();
    if revoked == 0 {
        return Err(Error(StatusCode::NOT_FOUND, "No such key".into()));
    }
    auth.keys.forget();
    Ok(())
}
