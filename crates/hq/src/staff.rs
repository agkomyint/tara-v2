//! Staff and roles: inviting, changing and removing.
use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    access::{Permission, Staff},
    audit::{self, Change, Origin},
};

const INVITE_MINUTES: i32 = 60;

/// Shown once. Only its hash is stored.
#[derive(Debug, Serialize)]
pub struct Invite {
    pub email: String,
    pub link: String,
    pub expires_in_minutes: i32,
}

fn email(input: &str) -> Result<String> {
    let email = input.trim().to_lowercase();
    let valid = email.len() <= 254
        && email
            .split_once('@')
            .is_some_and(|(name, host)| !name.is_empty() && host.contains('.') && !host.contains('@'))
        && !email.chars().any(|c| c.is_whitespace() || c.is_control());
    if !valid {
        return Err(bad("Enter an email address"));
    }
    Ok(email)
}

fn hash(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn beyond_you() -> Error {
    Error(StatusCode::FORBIDDEN, "You can only manage access that you hold yourself".into())
}

/// Two staff or role changes cannot run at once, so the last-owner and own-access rules cannot be raced.
async fn lock(tx: &mut Transaction<'_, Postgres>) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(714702903186)").execute(&mut **tx).await?;
    Ok(())
}

struct Member {
    owner: bool,
    roles: Vec<Uuid>,
    active: bool,
    enrolled: bool,
}

impl Member {
    fn record(&self) -> Value {
        json!({ "owner": self.owner, "roles": self.roles, "active": self.active })
    }
}

async fn member(tx: &mut Transaction<'_, Postgres>, email: &str) -> Result<Option<Member>> {
    Ok(
        sqlx::query("SELECT owner, roles, active, user_id IS NOT NULL AS enrolled FROM core.staff WHERE email = $1")
            .bind(email)
            .fetch_optional(&mut **tx)
            .await?
            .map(|r| Member {
                owner: r.get("owner"),
                roles: r.get("roles"),
                active: r.get("active"),
                enrolled: r.get("enrolled"),
            }),
    )
}

/// What these roles allow together. Every one of them must exist.
async fn permissions_of(tx: &mut Transaction<'_, Postgres>, roles: &[Uuid]) -> Result<BTreeSet<Permission>> {
    let rows = sqlx::query("SELECT permissions FROM core.role WHERE id = ANY($1) AND archived_at IS NULL")
        .bind(roles)
        .fetch_all(&mut **tx)
        .await?;
    if rows.len() != roles.len() {
        return Err(bad("One of those roles does not exist"));
    }
    Ok(rows
        .iter()
        .flat_map(|r| r.get::<Vec<String>, _>("permissions"))
        .filter_map(|key| Permission::parse(&key))
        .collect())
}

/// What a person holds now. Archived roles give nothing.
async fn held(tx: &mut Transaction<'_, Postgres>, member: &Member) -> Result<BTreeSet<Permission>> {
    let live: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM core.role WHERE id = ANY($1) AND archived_at IS NULL")
        .bind(&member.roles)
        .fetch_all(&mut **tx)
        .await?;
    permissions_of(tx, &live).await
}

/// Refuses to take ownership from the only owner who can still sign in.
async fn keep_an_owner(tx: &mut Transaction<'_, Postgres>, email: &str) -> Result<()> {
    let others: i64 = sqlx::query_scalar("SELECT count(*) FROM core.staff WHERE owner AND active AND user_id IS NOT NULL AND email <> $1")
        .bind(email)
        .fetch_one(&mut **tx)
        .await?;
    if others == 0 {
        return Err(Error(StatusCode::CONFLICT, "HQ must keep one owner who can sign in".into()));
    }
    Ok(())
}

async fn invite_link(tx: &mut Transaction<'_, Postgres>, hq_origin: &str, email: &str) -> Result<Invite> {
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    // An older link for the same person stops working.
    sqlx::query("DELETE FROM core.hq_invite WHERE email = $1 OR expires_at < now()")
        .bind(email)
        .execute(&mut **tx)
        .await?;
    sqlx::query("INSERT INTO core.hq_invite (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))")
        .bind(hash(&token))
        .bind(email)
        .bind(INVITE_MINUTES)
        .execute(&mut **tx)
        .await?;
    // After `#`, so opening the link does not send the token to a server, and it does not reach logs.
    Ok(Invite {
        email: email.into(),
        link: format!("{hq_origin}/enroll#{token}"),
        expires_in_minutes: INVITE_MINUTES,
    })
}

/// A removed person who is added back does not get their old sessions back.
async fn store(tx: &mut Transaction<'_, Postgres>, email: &str, owner: bool, roles: &[Uuid]) -> Result<()> {
    sqlx::query(
        "INSERT INTO core.staff (email, owner, roles) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET owner = excluded.owner, roles = excluded.roles, active = true,
            sessions_after = CASE WHEN core.staff.active THEN core.staff.sessions_after ELSE now() END",
    )
    .bind(email)
    .bind(owner)
    .bind(roles)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// `tara-core hq add-owner`: how the first owner is made, and the way back in if every owner is locked out.
/// It needs the server's own database access, which is the proof of who is running it.
pub async fn add_owner(db: &PgPool, hq_origin: &str, address: &str) -> Result<Invite> {
    let email = email(address)?;
    let mut tx = db.begin().await?;
    lock(&mut tx).await?;
    let before = member(&mut tx, &email).await?;
    let roles = before.as_ref().map_or_else(Vec::new, |m| m.roles.clone());
    store(&mut tx, &email, true, &roles).await?;
    let invite = invite_link(&mut tx, hq_origin, &email).await?;
    audit::write(
        &mut tx,
        None,
        &Origin::default(),
        Change {
            category: "access",
            action: "staff.add_owner",
            target: &email,
            before: before.map_or(Value::Null, |m| m.record()),
            after: json!({ "owner": true, "roles": roles, "active": true }),
            reason: "tara-core hq add-owner",
        },
    )
    .await?;
    tx.commit().await?;
    Ok(invite)
}

pub struct Saving<'a> {
    pub email: &'a str,
    pub owner: bool,
    pub roles: Vec<Uuid>,
    /// Also make a new passkey link for someone who already has a passkey.
    pub new_link: bool,
    pub reason: &'a str,
}

/// Adds someone or changes what they hold. A passkey link is returned for someone who has not signed in
/// yet, or when one is asked for.
pub async fn save(db: &PgPool, hq_origin: &str, by: &Staff, origin: &Origin, saving: Saving<'_>) -> Result<Option<Invite>> {
    let email = email(saving.email)?;
    if email == by.email {
        return Err(bad("You cannot change your own access"));
    }
    let mut roles = saving.roles;
    roles.sort_unstable();
    roles.dedup();
    let mut tx = db.begin().await?;
    lock(&mut tx).await?;
    let after = permissions_of(&mut tx, &roles).await?;
    if !by.covers(saving.owner, &after) {
        return Err(beyond_you());
    }
    let before = member(&mut tx, &email).await?;
    if let Some(member) = &before {
        // A passkey link for someone is a way into their access, so this covers what they hold now too.
        let holds = held(&mut tx, member).await?;
        if !by.covers(member.owner, &holds) {
            return Err(beyond_you());
        }
        if member.owner && member.active && member.enrolled && !saving.owner {
            keep_an_owner(&mut tx, &email).await?;
        }
    }
    let link_wanted = saving.new_link || !before.as_ref().is_some_and(|m| m.enrolled);
    store(&mut tx, &email, saving.owner, &roles).await?;
    let invite = if link_wanted {
        Some(invite_link(&mut tx, hq_origin, &email).await?)
    } else {
        None
    };
    audit::write(
        &mut tx,
        Some(by),
        origin,
        Change {
            category: "access",
            action: "staff.save",
            target: &email,
            before: before.map_or(Value::Null, |m| m.record()),
            after: json!({ "owner": saving.owner, "roles": roles, "active": true, "new_link": invite.is_some() }),
            reason: saving.reason,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(invite)
}

/// Ends someone's access at once. The row stays, turned off.
pub async fn remove(db: &PgPool, by: &Staff, origin: &Origin, address: &str, reason: &str) -> Result<()> {
    let email = email(address)?;
    if email == by.email {
        return Err(bad("You cannot remove yourself"));
    }
    let mut tx = db.begin().await?;
    lock(&mut tx).await?;
    let Some(before) = member(&mut tx, &email).await?.filter(|m| m.active) else {
        return Err(Error(StatusCode::NOT_FOUND, "No such staff member".into()));
    };
    let holds = held(&mut tx, &before).await?;
    if !by.covers(before.owner, &holds) {
        return Err(beyond_you());
    }
    if before.owner && before.enrolled {
        keep_an_owner(&mut tx, &email).await?;
    }
    sqlx::query("UPDATE core.staff SET active = false, sessions_after = now() WHERE email = $1")
        .bind(&email)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM core.hq_invite WHERE email = $1")
        .bind(&email)
        .execute(&mut *tx)
        .await?;
    audit::write(
        &mut tx,
        Some(by),
        origin,
        Change {
            category: "access",
            action: "staff.remove",
            target: &email,
            before: before.record(),
            after: json!({ "owner": before.owner, "roles": before.roles, "active": false }),
            reason,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub struct RoleSaving<'a> {
    /// `None` makes a new role.
    pub id: Option<Uuid>,
    pub name: &'a str,
    pub permissions: &'a [String],
    pub archived: bool,
    pub reason: &'a str,
}

/// Makes or changes a role. The route allows owners only. A role is archived, never deleted.
pub async fn save_role(db: &PgPool, by: &Staff, origin: &Origin, saving: RoleSaving<'_>) -> Result<Uuid> {
    let name = saving.name.trim();
    if !(1..=40).contains(&name.chars().count()) || name.chars().any(char::is_control) || name.eq_ignore_ascii_case("owner") {
        return Err(bad("A role name has 1 to 40 characters and is not \"Owner\""));
    }
    let permissions: BTreeSet<Permission> = saving
        .permissions
        .iter()
        .map(|key| Permission::parse(key).ok_or_else(|| bad("That permission does not exist")))
        .collect::<Result<_>>()?;
    let keys: Vec<&str> = permissions.iter().map(|p| p.key()).collect();
    let mut tx = db.begin().await?;
    lock(&mut tx).await?;
    let taken: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.role WHERE lower(name) = lower($1) AND archived_at IS NULL AND id IS DISTINCT FROM $2)")
            .bind(name)
            .bind(saving.id)
            .fetch_one(&mut *tx)
            .await?;
    if taken && !saving.archived {
        return Err(Error(StatusCode::CONFLICT, "There is already a role with that name".into()));
    }
    let (id, before) = match saving.id {
        Some(id) => {
            let row = sqlx::query("SELECT name, permissions, archived_at IS NOT NULL AS archived FROM core.role WHERE id = $1")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such role".into()))?;
            let before = json!({
                "name": row.get::<String, _>("name"), "permissions": row.get::<Vec<String>, _>("permissions"),
                "archived": row.get::<bool, _>("archived"),
            });
            sqlx::query(
                "UPDATE core.role SET name = $2, permissions = $3,
                        archived_at = CASE WHEN $4 THEN coalesce(archived_at, now()) END WHERE id = $1",
            )
            .bind(id)
            .bind(name)
            .bind(&keys)
            .bind(saving.archived)
            .execute(&mut *tx)
            .await?;
            (id, before)
        }
        None => {
            let id: Uuid = sqlx::query_scalar("INSERT INTO core.role (name, permissions) VALUES ($1, $2) RETURNING id")
                .bind(name)
                .bind(&keys)
                .fetch_one(&mut *tx)
                .await?;
            (id, Value::Null)
        }
    };
    audit::write(
        &mut tx,
        Some(by),
        origin,
        Change {
            category: "access",
            action: "role.save",
            target: &id.to_string(),
            before,
            after: json!({ "name": name, "permissions": keys, "archived": saving.id.is_some() && saving.archived }),
            reason: saving.reason,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(id)
}

pub async fn list(db: &PgPool) -> Result<Value> {
    let rows = sqlx::query(
        "SELECT t.email, t.owner, t.roles, t.active, t.user_id IS NOT NULL AS enrolled,
                (SELECT count(*) FROM public.passkey p WHERE p.user_id = t.user_id) AS passkeys
         FROM core.staff t ORDER BY t.active DESC, t.email",
    )
    .fetch_all(db)
    .await?;
    let staff: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "email": r.get::<String, _>("email"), "owner": r.get::<bool, _>("owner"), "roles": r.get::<Vec<Uuid>, _>("roles"),
                "active": r.get::<bool, _>("active"), "enrolled": r.get::<bool, _>("enrolled"), "passkeys": r.get::<i64, _>("passkeys"),
            })
        })
        .collect();
    Ok(json!({ "staff": staff }))
}

/// The roles in use, and every permission a role can hold.
pub async fn roles(db: &PgPool) -> Result<Value> {
    let rows = sqlx::query("SELECT id, name, permissions FROM core.role WHERE archived_at IS NULL ORDER BY created_at, name")
        .fetch_all(db)
        .await?;
    let roles: Vec<Value> = rows
        .iter()
        .map(|r| json!({ "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "permissions": r.get::<Vec<String>, _>("permissions") }))
        .collect();
    let permissions: Vec<Value> = Permission::GRANTABLE
        .iter()
        .map(|p| json!({ "key": p.key(), "label": p.label(), "sensitive": p.sensitive() }))
        .collect();
    Ok(json!({ "roles": roles, "permissions": permissions }))
}
