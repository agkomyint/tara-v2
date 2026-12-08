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

use crate::{GATEWAY_PREFIX, KEY_PREFIX, KIND_GATEWAY, KIND_INTERNAL, KIND_TARASPACE, TARASPACE_PREFIX, User, Via, unauthorized};

const MAX_KEYS: i64 = 50;
const MAX_TARASPACE_KEYS: i64 = 5;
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
    good: HashMap<String, (User, String, Vec<String>, Instant)>,
    bad: HashMap<String, Instant>,
    misses: Vec<Instant>,
}

fn hash(secret: &str) -> String {
    format!("{:x}", Sha256::digest(secret.as_bytes()))
}

fn issue_secret(kind: &str) -> String {
    let body = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    if kind == KIND_GATEWAY {
        format!("{GATEWAY_PREFIX}{body}")
    } else if kind == KIND_TARASPACE {
        format!("{TARASPACE_PREFIX}{body}")
    } else {
        format!("{KEY_PREFIX}{body}")
    }
}

impl Cache {
    fn entries(&self) -> std::sync::MutexGuard<'_, Entries> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The key's account, its kind and its scopes.
    pub(crate) async fn check(&self, db: &PgPool, secret: &str) -> Result<(User, String, Vec<String>)> {
        let key = hash(secret);
        {
            let mut entries = self.entries();
            if let Some((user, kind, scopes, at)) = entries.good.get(&key)
                && at.elapsed() < CACHE_TTL
            {
                return Ok((user.clone(), kind.clone(), scopes.clone()));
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
            "SELECT a.id, a.role, k.kind, k.scopes, k.expires_at FROM core.account a JOIN core.api_key k ON k.account_id = a.id
             WHERE k.token_hash = $1 AND k.revoked_at IS NULL AND a.active AND (k.expires_at IS NULL OR k.expires_at > now())",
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
            key_kind: None,
            scopes: Vec::new(),
        };
        if entries.good.len() >= CACHE_MAX {
            entries.good.clear();
        }
        let kind: String = row.get("kind");
        let scopes: Vec<String> = row.get::<Option<Vec<String>>, _>("scopes").unwrap_or_default();
        // Touch last use in the background; a slow update never blocks auth.
        let touch = key.clone();
        let pool = db.clone();
        tokio::spawn(async move {
            let _ = sqlx::query("UPDATE core.api_key SET last_used_at = now() WHERE token_hash = $1")
                .bind(touch)
                .execute(&pool)
                .await;
        });
        entries.good.insert(key, (user.clone(), kind.clone(), scopes.clone(), Instant::now()));
        Ok((user, kind, scopes))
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
    /// `gateway`, `taraspace`, or `internal` (the hidden service key). Old `models`/`platform` read back aliased.
    pub kind: String,
    pub scopes: Vec<String>,
    /// The internal key: shown so its use is visible, never changed or revoked by the person.
    pub locked: bool,
}

#[derive(Serialize)]
pub struct NewApiKey {
    pub id: Uuid,
    pub name: String,
    pub prefix: String,
    /// Shown this once.
    pub key: String,
    pub kind: String,
    pub scopes: Vec<String>,
}

fn clean_scopes(scopes: &[String]) -> Vec<String> {
    let mut out: Vec<String> = scopes
        .iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 64
                && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
                && (s.starts_with("gateway.") || s.starts_with("orbits."))
        })
        .collect();
    out.sort();
    out.dedup();
    out.truncate(32);
    out
}

pub async fn add_key(auth: &crate::Auth, account: Uuid, name: &str, kind: &str) -> Result<NewApiKey> {
    add_scoped_key(auth, account, name, kind, &[], None, None).await
}

pub async fn add_scoped_key(
    auth: &crate::Auth,
    account: Uuid,
    name: &str,
    kind: &str,
    scopes: &[String],
    expires_at: Option<String>,
    created_by: Option<Uuid>,
) -> Result<NewApiKey> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(bad("Give the key a name of 1 to 100 characters"));
    }
    // v2 names with old aliases for one release.
    let kind = match kind {
        "models" => KIND_GATEWAY,
        "platform" => KIND_TARASPACE,
        "taraspace" if name != "Taraspace (built in)" => KIND_TARASPACE,
        k if k == KIND_GATEWAY || k == KIND_TARASPACE => k,
        _ => return Err(bad("kind is gateway or taraspace")),
    };
    let scopes = clean_scopes(scopes);
    if kind == KIND_TARASPACE && !scopes.is_empty() {
        return Err(bad("Taraspace keys hold full control; scopes are for Gateway keys"));
    }
    let mut tx = auth.db.begin().await?;
    // Lock the account so parallel requests cannot pass the limit together.
    sqlx::query("SELECT id FROM core.account WHERE id = $1 FOR UPDATE")
        .bind(account)
        .execute(&mut *tx)
        .await?;
    let held: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL AND kind IN ('gateway','models')",
    )
    .bind(account)
    .fetch_one(&mut *tx)
    .await?;
    let held_control: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL AND kind IN ('taraspace','platform') AND name <> 'Taraspace (built in)'",
    )
    .bind(account)
    .fetch_one(&mut *tx)
    .await?;
    if kind == KIND_GATEWAY && held >= MAX_KEYS {
        return Err(bad("You have 50 gateway keys already; revoke one first"));
    }
    if kind == KIND_TARASPACE && held_control >= MAX_TARASPACE_KEYS {
        return Err(bad("You have 5 Taraspace keys already; revoke one first"));
    }
    let secret = issue_secret(kind);
    let prefix = secret[..13.min(secret.len())].to_string();
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.api_key (id, account_id, name, prefix, token_hash, kind, scopes, expires_at, created_by_key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9)")
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(&prefix)
        .bind(hash(&secret))
        .bind(kind)
        .bind(&scopes)
        .bind(expires_at)
        .bind(created_by)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    auth.keys.forget();
    Ok(NewApiKey {
        id,
        name: name.into(),
        prefix,
        key: secret,
        kind: kind.into(),
        scopes,
    })
}

/// Every account gets one `Default` gateway key on first use. Revoking it never signs the person out.
pub async fn ensure_default_gateway_key(auth: &crate::Auth, account: Uuid) -> Result<()> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL AND kind IN ('gateway','models'))",
    )
    .bind(account)
    .fetch_one(&auth.db)
    .await?;
    if exists {
        return Ok(());
    }
    let _ = add_scoped_key(auth, account, "Default", KIND_GATEWAY, &[], None, None).await;
    Ok(())
}

pub async fn list_keys(auth: &crate::Auth, account: Uuid) -> Result<Vec<ApiKey>> {
    let _ = ensure_default_gateway_key(auth, account).await;
    let rows = sqlx::query(
        "SELECT id, name, prefix, kind, COALESCE(scopes,'{}') AS scopes, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL ORDER BY (kind IN ('internal','taraspace') AND name = 'Taraspace (built in)') DESC, api_key.created_at DESC",
    )
    .bind(account)
    .fetch_all(&auth.db)
    .await?;
    Ok(rows
        .iter()
        .map(|row| {
            let raw: String = row.get("kind");
            let kind = crate::normalize_kind(&raw).to_string();
            let internal = kind == KIND_INTERNAL || (raw == KIND_TARASPACE && row.get::<String, _>("name") == "Taraspace (built in)");
            ApiKey {
                id: row.get("id"),
                name: row.get("name"),
                // Nothing of the internal key's secret is shown, not even its start.
                prefix: if internal { String::new() } else { row.get("prefix") },
                created_at: row.get("created_at"),
                locked: internal,
                kind,
                scopes: row.get::<Option<Vec<String>>, _>("scopes").unwrap_or_default(),
            }
        })
        .collect())
}

/// Revoked keys are kept, so old request records still point at something.
pub async fn revoke_key(auth: &crate::Auth, account: Uuid, id: Uuid) -> Result<()> {
    let revoked = sqlx::query("UPDATE core.api_key SET revoked_at = now() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL AND kind NOT IN ('internal') AND NOT (kind = 'taraspace' AND name = 'Taraspace (built in)')")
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

// ---------- the built-in Taraspace key ----------

/// What seals the built-in keys and other secrets the core must read back: derived from `CORE_API_KEY`. If that
/// changes, sealed built-in keys no longer open and are simply replaced.
fn sealer() -> Result<aes_gcm::Aes256Gcm> {
    use aes_gcm::KeyInit;
    let secret = crate::service_secret().ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "CORE_API_KEY is not set".into()))?;
    let key = Sha256::digest(format!("tara-seal:{secret}").as_bytes());
    Ok(aes_gcm::Aes256Gcm::new_from_slice(&key).expect("32 bytes"))
}

/// Seals a secret the core keeps and must read back (the built-in key, a person's other-gateway key).
pub fn seal(text: &str) -> Result<Vec<u8>> {
    use aes_gcm::aead::{Aead, AeadCore, OsRng};
    let cipher = sealer()?;
    let nonce = aes_gcm::Aes256Gcm::generate_nonce(&mut OsRng);
    let mut out = nonce.to_vec();
    out.extend(
        cipher
            .encrypt(&nonce, text.as_bytes())
            .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR, "could not seal".into()))?,
    );
    Ok(out)
}

pub fn open(sealed: &[u8]) -> Result<String> {
    use aes_gcm::aead::Aead;
    let failed = || Error(StatusCode::INTERNAL_SERVER_ERROR, "could not open a sealed secret".into());
    if sealed.len() < 13 {
        return Err(failed());
    }
    let (nonce, body) = sealed.split_at(12);
    let plain = sealer()?.decrypt(aes_gcm::Nonce::from_slice(nonce), body).map_err(|_| failed())?;
    String::from_utf8(plain).map_err(|_| failed())
}

/// The person's internal service key, made the first time Taraspace needs it. Its secret never leaves the core.
/// Accepts the old `taraspace` built-in row for one release.
pub async fn builtin_key(auth: &crate::Auth, account: Uuid) -> Result<String> {
    let row = sqlx::query("SELECT id, sealed FROM core.api_key WHERE account_id = $1 AND kind IN ('internal','taraspace') AND name = 'Taraspace (built in)' AND revoked_at IS NULL")
        .bind(account)
        .fetch_optional(&auth.db)
        .await?;
    if let Some(row) = &row {
        if let Some(secret) = row.get::<Option<Vec<u8>>, _>("sealed").and_then(|sealed| open(&sealed).ok()) {
            return Ok(secret);
        }
        // Sealed with an old CORE_API_KEY: replace it.
        sqlx::query("UPDATE core.api_key SET revoked_at = now() WHERE id = $1")
            .bind(row.get::<Uuid, _>("id"))
            .execute(&auth.db)
            .await?;
        auth.keys.forget();
    }
    let secret = issue_secret(KIND_INTERNAL);
    let inserted = sqlx::query(
        "INSERT INTO core.api_key (id, account_id, name, prefix, token_hash, kind, sealed) VALUES ($1, $2, 'Taraspace (built in)', $3, $4, 'internal', $5)
         ON CONFLICT DO NOTHING",
    )
    .bind(Uuid::new_v4())
    .bind(account)
    .bind(&secret[..13.min(secret.len())])
    .bind(hash(&secret))
    .bind(seal(&secret)?)
    .execute(&auth.db)
    .await?
    .rows_affected();
    if inserted == 0 {
        // Another copy made it at the same moment.
        return Box::pin(builtin_key(auth, account)).await;
    }
    tracing::info!(%account, "built-in Taraspace key made");
    Ok(secret)
}
