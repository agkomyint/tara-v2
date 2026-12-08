//! The vault: a member's API keys, passwords, tokens and SSH keys, kept so Tara can use them without anyone pasting
//! them into a chat. This crate owns `core.secret`, `core.secret_version` and `core.secret_event`.
//!
//! - Values go in only through the member's own screen (`/v1/secrets`, signed-in session only) or are made here
//!   (SSH keys). No chat tool takes or returns a value; Tara asks with `ask_for_secret`, which opens the paste form.
//! - Tara writes `{{secret.NAME}}` in a tool's arguments; the core puts the value in just before the tool runs
//!   (`fill`) and replaces every value of the member's with `[secret NAME]` in what comes back (`redact`).
//! - Envelope sealing: each version has its own data key, sealed with the master key (`SECRETS_KEY`).
//! - Every set, use, reveal and change is recorded in `core.secret_event`, never the value.
#![forbid(unsafe_code)]

mod routes;
mod tools;

use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, AeadCore, OsRng, Payload, rand_core::RngCore},
};
use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use routes::router;
pub use tools::Spec;

pub const MAX_VALUE: usize = 64 * 1024;
pub const MAX_SECRETS: i64 = 500;
pub const KINDS: [&str; 5] = ["api_key", "password", "token", "ssh_key", "other"];
const OPEN: &str = "{{secret.";
const CLOSE: &str = "}}";
const TIME: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

#[derive(Clone)]
pub struct Secrets {
    db: PgPool,
    auth: tara_auth::Auth,
    master: Option<Aes256Gcm>,
}

/// A secret as lists show it: never its value.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub note: String,
    pub public_key: Option<String>,
    pub tara_may_use: bool,
    pub version: i32,
    pub updated_at: String,
    pub used_at: Option<String>,
    pub archived: bool,
}

#[derive(Clone, Copy)]
pub enum By {
    Person,
    Tara,
}

impl By {
    fn as_str(self) -> &'static str {
        match self {
            By::Person => "person",
            By::Tara => "tara",
        }
    }
}

fn off() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "The vault is off on this server".into())
}

fn internal(what: &str) -> Error {
    Error(StatusCode::INTERNAL_SERVER_ERROR, what.into())
}

fn not_found() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such secret".into())
}

pub fn check_name(name: &str) -> Result<()> {
    let ok = (1..=64).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_uppercase())
        && name.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
    if ok {
        Ok(())
    } else {
        Err(bad(
            "A secret's name is 1 to 64 capital letters, digits and _, starting with a letter, like GITHUB_TOKEN",
        ))
    }
}

fn check_note(note: &str) -> Result<()> {
    if note.chars().count() > 300 {
        Err(bad("A note is at most 300 characters"))
    } else {
        Ok(())
    }
}

/// The names written as `{{secret.NAME}}` anywhere in these arguments.
pub fn names_in(value: &Value) -> Vec<String> {
    let mut found = Vec::new();
    walk(value, &mut |text| {
        let mut rest = text;
        while let Some(start) = rest.find(OPEN) {
            let after = &rest[start + OPEN.len()..];
            let Some(end) = after.find(CLOSE) else { break };
            let name = after[..end].trim().to_owned();
            if !found.contains(&name) {
                found.push(name);
            }
            rest = &after[end + CLOSE.len()..];
        }
    });
    found
}

fn walk(value: &Value, each: &mut impl FnMut(&str)) {
    match value {
        Value::String(text) => each(text),
        Value::Array(items) => items.iter().for_each(|item| walk(item, each)),
        Value::Object(map) => map.values().for_each(|item| walk(item, each)),
        _ => {}
    }
}

fn map_strings(value: Value, change: &impl Fn(String) -> String) -> Value {
    match value {
        Value::String(text) => Value::String(change(text)),
        Value::Array(items) => Value::Array(items.into_iter().map(|item| map_strings(item, change)).collect()),
        Value::Object(map) => Value::Object(map.into_iter().map(|(key, item)| (key, map_strings(item, change))).collect()),
        other => other,
    }
}

impl Secrets {
    pub fn new(db: PgPool, auth: tara_auth::Auth, var: impl Fn(&str) -> Option<String>) -> Self {
        let master = var("SECRETS_KEY")
            .and_then(|k| base64::engine::general_purpose::STANDARD.decode(k.trim()).ok())
            .filter(|k| k.len() == 32)
            .map(|k| Aes256Gcm::new_from_slice(&k).expect("32 bytes"));
        if master.is_none() {
            tracing::warn!("the vault is off: set SECRETS_KEY to 32 random bytes in base64");
        }
        Self { db, auth, master }
    }

    pub fn available(&self) -> bool {
        self.master.is_some()
    }

    // ---------- sealing ----------

    fn seal_with(key: &Aes256Gcm, plain: &[u8], aad: &[u8]) -> Result<Vec<u8>> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let mut out = nonce.to_vec();
        out.extend(key.encrypt(&nonce, Payload { msg: plain, aad }).map_err(|_| internal("could not seal"))?);
        Ok(out)
    }

    fn open_with(key: &Aes256Gcm, sealed: &[u8], aad: &[u8]) -> Result<Vec<u8>> {
        if sealed.len() < 13 {
            return Err(internal("bad sealed secret"));
        }
        let (nonce, body) = sealed.split_at(12);
        key.decrypt(Nonce::from_slice(nonce), Payload { msg: body, aad })
            .map_err(|_| internal("could not open a secret"))
    }

    /// (sealed data key, sealed value) for one version. Binding both to the secret and version stops a sealed value
    /// being moved onto another row.
    fn seal(&self, id: Uuid, version: i32, value: &str) -> Result<(Vec<u8>, Vec<u8>)> {
        let master = self.master.as_ref().ok_or_else(off)?;
        let aad = format!("{id}:{version}");
        let mut data = [0u8; 32];
        OsRng.fill_bytes(&mut data);
        let sealed_key = Self::seal_with(master, &data, aad.as_bytes())?;
        let key = Aes256Gcm::new_from_slice(&data).expect("32 bytes");
        Ok((sealed_key, Self::seal_with(&key, value.as_bytes(), aad.as_bytes())?))
    }

    fn open(&self, id: Uuid, version: i32, data_key: &[u8], value: &[u8]) -> Result<String> {
        let master = self.master.as_ref().ok_or_else(off)?;
        let aad = format!("{id}:{version}");
        let data = Self::open_with(master, data_key, aad.as_bytes())?;
        let key = Aes256Gcm::new_from_slice(&data).map_err(|_| internal("bad data key"))?;
        String::from_utf8(Self::open_with(&key, value, aad.as_bytes())?).map_err(|_| internal("bad secret"))
    }

    async fn record(&self, account: Uuid, secret: Uuid, action: &str, by: By, tool: Option<&str>) -> Result<()> {
        sqlx::query("INSERT INTO core.secret_event (secret_id, account_id, action, by, tool) VALUES ($1, $2, $3, $4, $5)")
            .bind(secret)
            .bind(account)
            .bind(action)
            .bind(by.as_str())
            .bind(tool)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    // ---------- reading ----------

    pub async fn list(&self, account: Uuid, archived: bool) -> Result<Vec<Summary>> {
        let rows = sqlx::query(&format!(
            "SELECT id, name, kind, note, public_key, tara_may_use, version, archived_at IS NOT NULL AS archived,
                    to_char(updated_at AT TIME ZONE 'UTC', '{TIME}') AS updated,
                    to_char(used_at AT TIME ZONE 'UTC', '{TIME}') AS used
             FROM core.secret WHERE account_id = $1 AND (archived_at IS NOT NULL) = $2 ORDER BY name"
        ))
        .bind(account)
        .bind(archived)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| Summary {
                id: row.get("id"),
                name: row.get("name"),
                kind: row.get("kind"),
                note: row.get("note"),
                public_key: row.get("public_key"),
                tara_may_use: row.get("tara_may_use"),
                version: row.get("version"),
                updated_at: row.get("updated"),
                used_at: row.get("used"),
                archived: row.get("archived"),
            })
            .collect())
    }

    /// The member reads a value on their own screen. Recorded.
    pub async fn reveal(&self, account: Uuid, id: Uuid) -> Result<String> {
        let row = sqlx::query(
            "SELECT s.version, v.data_key, v.value FROM core.secret s JOIN core.secret_version v ON v.secret_id = s.id AND v.version = s.version
             WHERE s.id = $1 AND s.account_id = $2",
        )
        .bind(id)
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(not_found)?;
        let value = self.open(id, row.get("version"), row.get("data_key"), row.get("value"))?;
        self.record(account, id, "reveal", By::Person, None).await?;
        Ok(value)
    }

    /// What was done with one secret, newest first.
    pub async fn history(&self, account: Uuid, id: Uuid) -> Result<Vec<Value>> {
        let rows = sqlx::query(&format!(
            "SELECT e.action, e.by, e.tool, to_char(e.at AT TIME ZONE 'UTC', '{TIME}') AS at
             FROM core.secret_event e JOIN core.secret s ON s.id = e.secret_id
             WHERE e.secret_id = $1 AND s.account_id = $2 ORDER BY e.at DESC LIMIT 200"
        ))
        .bind(id)
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| serde_json::json!({"action": row.get::<String, _>("action"), "by": row.get::<String, _>("by"), "tool": row.get::<Option<String>, _>("tool"), "at": row.get::<String, _>("at")}))
            .collect())
    }

    // ---------- changing ----------

    /// Saves a value under a name: a new secret, or a new version of the one already named so.
    pub async fn set(&self, account: Uuid, name: &str, kind: &str, value: &str, note: &str, tara_may_use: bool) -> Result<Uuid> {
        self.put(account, name, kind, value, note, None, tara_may_use, "set", By::Person).await
    }

    #[allow(clippy::too_many_arguments)]
    async fn put(
        &self,
        account: Uuid,
        name: &str,
        kind: &str,
        value: &str,
        note: &str,
        public_key: Option<&str>,
        tara_may_use: bool,
        action: &str,
        by: By,
    ) -> Result<Uuid> {
        if self.master.is_none() {
            return Err(off());
        }
        check_name(name)?;
        check_note(note)?;
        if !KINDS.contains(&kind) {
            return Err(bad("kind is api_key, password, token, ssh_key or other"));
        }
        if value.is_empty() || value.len() > MAX_VALUE {
            return Err(bad("A value is 1 byte to 64 KB"));
        }
        let mut tx = self.db.begin().await?;
        let existing = sqlx::query("SELECT id, version FROM core.secret WHERE account_id = $1 AND name = $2 AND archived_at IS NULL FOR UPDATE")
            .bind(account)
            .bind(name)
            .fetch_optional(&mut *tx)
            .await?;
        let (id, version) = match existing {
            Some(row) => {
                let id: Uuid = row.get("id");
                let version: i32 = row.get::<i32, _>("version") + 1;
                sqlx::query("UPDATE core.secret SET version = $2, kind = $3, note = $4, public_key = $5, tara_may_use = $6, updated_at = now() WHERE id = $1")
                    .bind(id)
                    .bind(version)
                    .bind(kind)
                    .bind(note)
                    .bind(public_key)
                    .bind(tara_may_use)
                    .execute(&mut *tx)
                    .await?;
                (id, version)
            }
            None => {
                let count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.secret WHERE account_id = $1 AND archived_at IS NULL")
                    .bind(account)
                    .fetch_one(&mut *tx)
                    .await?;
                if count >= MAX_SECRETS {
                    return Err(Error(StatusCode::TOO_MANY_REQUESTS, format!("The vault holds at most {MAX_SECRETS} secrets")));
                }
                let id = Uuid::new_v4();
                sqlx::query("INSERT INTO core.secret (id, account_id, name, kind, note, public_key, tara_may_use) VALUES ($1, $2, $3, $4, $5, $6, $7)")
                    .bind(id)
                    .bind(account)
                    .bind(name)
                    .bind(kind)
                    .bind(note)
                    .bind(public_key)
                    .bind(tara_may_use)
                    .execute(&mut *tx)
                    .await?;
                (id, 1)
            }
        };
        let (data_key, sealed) = self.seal(id, version, value)?;
        sqlx::query("INSERT INTO core.secret_version (secret_id, version, data_key, value) VALUES ($1, $2, $3, $4)")
            .bind(id)
            .bind(version)
            .bind(data_key)
            .bind(sealed)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO core.secret_event (secret_id, account_id, action, by) VALUES ($1, $2, $3, $4)")
            .bind(id)
            .bind(account)
            .bind(action)
            .bind(by.as_str())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Makes an Ed25519 SSH key in the vault and gives back its public half; the private half never leaves.
    pub async fn generate_ssh(&self, account: Uuid, name: &str, note: &str, by: By) -> Result<(Uuid, String)> {
        use russh::keys::ssh_key::{LineEnding, PrivateKey, private::Ed25519Keypair};
        let mut seed = [0u8; 32];
        OsRng.fill_bytes(&mut seed);
        let mut key = PrivateKey::from(Ed25519Keypair::from_seed(&seed));
        key.set_comment(format!("tara-{}", name.to_lowercase()));
        let private = key.to_openssh(LineEnding::LF).map_err(|_| internal("could not write the key"))?;
        let public = key.public_key().to_openssh().map_err(|_| internal("could not write the key"))?;
        let id = self.put(account, name, "ssh_key", &private, note, Some(&public), true, "generate", by).await?;
        Ok((id, public))
    }

    /// The note, whether Tara may use it, archived or back.
    pub async fn change(&self, account: Uuid, id: Uuid, note: Option<&str>, tara_may_use: Option<bool>, archived: Option<bool>, by: By) -> Result<()> {
        if let Some(note) = note {
            check_note(note)?;
        }
        let row = sqlx::query("SELECT name, archived_at IS NOT NULL AS archived FROM core.secret WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(not_found)?;
        let was: bool = row.get("archived");
        if archived == Some(false) && was {
            let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.secret WHERE account_id = $1 AND name = $2 AND archived_at IS NULL)")
                .bind(account)
                .bind(row.get::<String, _>("name"))
                .fetch_one(&self.db)
                .await?;
            if taken {
                return Err(Error(StatusCode::CONFLICT, "Another secret has that name now".into()));
            }
        }
        sqlx::query(
            "UPDATE core.secret SET note = coalesce($3, note), tara_may_use = coalesce($4, tara_may_use),
                archived_at = CASE WHEN $5::boolean IS NULL THEN archived_at WHEN $5 THEN coalesce(archived_at, now()) ELSE NULL END,
                updated_at = now()
             WHERE id = $1 AND account_id = $2",
        )
        .bind(id)
        .bind(account)
        .bind(note)
        .bind(tara_may_use)
        .bind(archived)
        .execute(&self.db)
        .await?;
        let action = match archived {
            Some(true) if !was => "archive",
            Some(false) if was => "restore",
            _ => "change",
        };
        self.record(account, id, action, by, None).await
    }

    // ---------- Tara using them ----------

    /// Every live value of the member's, newest version, with its name. At most `MAX_SECRETS`.
    async fn values(&self, account: Uuid) -> Result<Vec<(Uuid, String, bool, String)>> {
        if self.master.is_none() {
            return Ok(Vec::new());
        }
        let rows = sqlx::query(
            "SELECT s.id, s.name, s.tara_may_use, s.version, v.data_key, v.value FROM core.secret s
             JOIN core.secret_version v ON v.secret_id = s.id AND v.version = s.version
             WHERE s.account_id = $1 AND s.archived_at IS NULL",
        )
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        rows.iter()
            .map(|row| {
                let id: Uuid = row.get("id");
                Ok((
                    id,
                    row.get("name"),
                    row.get("tara_may_use"),
                    self.open(id, row.get("version"), row.get("data_key"), row.get("value"))?,
                ))
            })
            .collect()
    }

    /// One of the member's own values by name, for an app that uses it on their behalf (Markets reads the CoinGecko
    /// key this way). `None` when the vault is off or there is no such secret. Only the member's own screen shows it.
    pub async fn named(&self, account: Uuid, name: &str) -> Result<Option<String>> {
        let found = self.values(account).await?.into_iter().find(|(_, held, ..)| held == name);
        if let Some((id, _, _, value)) = found {
            sqlx::query("UPDATE core.secret SET used_at = now() WHERE id = $1")
                .bind(id)
                .execute(&self.db)
                .await?;
            return Ok(Some(value));
        }
        Ok(None)
    }

    /// Puts each `{{secret.NAME}}` in these arguments' place with its value, for `tool`, and records the use.
    /// A name that does not exist, or that Tara may not use, refuses the whole call.
    pub async fn fill(&self, account: Uuid, tool: &str, arguments: Value) -> Result<Value> {
        let names = names_in(&arguments);
        if names.is_empty() {
            return Ok(arguments);
        }
        if self.master.is_none() {
            return Err(off());
        }
        let all = self.values(account).await?;
        let mut chosen = Vec::new();
        for name in &names {
            let (id, _, may, value) = all.iter().find(|(_, held, ..)| held == name).ok_or_else(|| {
                bad(&format!(
                    "There is no secret named {name}. list_secrets shows them; ask_for_secret asks the person for one."
                ))
            })?;
            if !may {
                return Err(Error(
                    StatusCode::FORBIDDEN,
                    format!("The person keeps {name} for themselves; Tara may not use it"),
                ));
            }
            chosen.push((*id, name.clone(), value.clone()));
        }
        for (id, ..) in &chosen {
            self.record(account, *id, "use", By::Tara, Some(tool)).await?;
            sqlx::query("UPDATE core.secret SET used_at = now() WHERE id = $1")
                .bind(id)
                .execute(&self.db)
                .await?;
        }
        Ok(map_strings(arguments, &|text| {
            let mut text = text;
            for (_, name, value) in &chosen {
                for spelling in [format!("{OPEN}{name}{CLOSE}"), format!("{OPEN} {name} {CLOSE}")] {
                    text = text.replace(&spelling, value);
                }
            }
            text
        }))
    }

    /// Replaces any of the member's values in what a tool gave back with `[secret NAME]`, so the model never reads
    /// one: whole values, and each long line of a value that has several (a private key printed in part).
    pub async fn redact(&self, account: Uuid, result: Value) -> Result<Value> {
        let all = self.values(account).await?;
        if all.is_empty() {
            return Ok(result);
        }
        let mut pieces: Vec<(String, String)> = Vec::new();
        for (_, name, _, value) in all {
            let mark = format!("[secret {name}]");
            for line in value.lines().map(str::trim).filter(|line| line.len() >= 16 && *line != value.trim()) {
                pieces.push((line.to_owned(), mark.clone()));
            }
            if value.trim().len() >= 6 {
                pieces.push((value.trim().to_owned(), mark));
            }
        }
        // Longest first, so a whole value goes before the lines inside it.
        pieces.sort_by_key(|(piece, _)| std::cmp::Reverse(piece.len()));
        Ok(map_strings(result, &|text| {
            let mut text = text;
            for (piece, mark) in &pieces {
                if text.contains(piece.as_str()) {
                    text = text.replace(piece.as_str(), mark);
                }
            }
            text
        }))
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_names() {
        let args =
            json!({"command": "curl -H 'Authorization: Bearer {{secret.GITHUB_TOKEN}}' x {{secret. B }} {{secret.GITHUB_TOKEN}}", "n": [{"x": "{{secret.C"}]});
        assert_eq!(names_in(&args), vec!["GITHUB_TOKEN", "B"]);
    }

    #[test]
    fn names() {
        assert!(check_name("GITHUB_TOKEN").is_ok());
        assert!(check_name("github").is_err());
        assert!(check_name("1A").is_err());
        assert!(check_name("A-B").is_err());
    }
}
