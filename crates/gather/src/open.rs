//! Drop-ins: one member hosts a 30-minute topic, up to three others join, and everyone in it gets the call. Also what
//! a call knows about the Gather meeting it belongs to.
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row as _;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Gather, MAX_PEOPLE, first_name, matching, new_room};

pub const MAX_TITLE: usize = 80;
pub const MAX_ABOUT: usize = 300;
pub const HOSTED_PER_DAY: i64 = 5;
/// After leaving the call, a seat is held this long so a dropped connection can come back.
pub const HOLD_SECONDS: i64 = 120;
const ISO: &str = r#"'YYYY-MM-DD"T"HH24:MI:SS"Z"'"#;
/// The call opens this long before the start, and the drop-in is over after its minutes.
const STATE: &str = "CASE WHEN now() >= o.starts_at + make_interval(mins => o.minutes) THEN 'over'
     WHEN now() >= o.starts_at - interval '5 minutes' THEN 'live' ELSE 'upcoming' END";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewOpen {
    pub title: String,
    #[serde(default)]
    pub about: String,
    #[serde(default)]
    pub language: String,
    /// `now`, or a time such as `2026-12-08T14:00:00Z` within two weeks.
    #[serde(default = "now")]
    pub starts_at: String,
}

fn now() -> String {
    "now".into()
}

fn refused(message: &str) -> Error {
    Error(StatusCode::CONFLICT, message.into())
}

fn gone() -> Error {
    Error(StatusCode::NOT_FOUND, "This drop-in is not open any more".into())
}

impl Gather {
    /// Drop-ins that have not ended, soonest first. The call's code is only for the host and those who joined.
    pub async fn opens(&self, account: Uuid) -> Result<Value> {
        let rows = sqlx::query(&format!(
            "SELECT o.id, o.title, o.about, o.language, o.room_code, o.host_id = $1 AS is_host, u.name, {STATE} AS state,
                    to_char(o.starts_at AT TIME ZONE 'UTC', {ISO}) AS starts_at,
                    to_char((o.starts_at + make_interval(mins => o.minutes)) AT TIME ZONE 'UTC', {ISO}) AS ends_at
             FROM core.gather_open o JOIN public.\"user\" u ON u.id = o.host_id JOIN core.account a ON a.id = o.host_id
             WHERE o.status = 'open' AND a.active AND o.starts_at + make_interval(mins => o.minutes) > now()
               AND NOT EXISTS (SELECT 1 FROM core.block b WHERE (b.blocker_id = $1 AND b.blocked_id = o.host_id) OR (b.blocker_id = o.host_id AND b.blocked_id = $1))
             ORDER BY o.starts_at LIMIT 40"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let ids: Vec<Uuid> = rows.iter().map(|row| row.get("id")).collect();
        // Someone who left the call a while ago has given their seat back.
        let members = sqlx::query(
            "SELECT m.open_id, m.account_id = $2 AS me, u.name FROM core.gather_open_member m JOIN public.\"user\" u ON u.id = m.account_id
             WHERE m.open_id = ANY($1) AND (m.left_at IS NULL OR m.left_at > now() - make_interval(secs => $3))
             ORDER BY m.joined_at",
        )
        .bind(&ids)
        .bind(account)
        .bind(HOLD_SECONDS as f64)
        .fetch_all(&self.db)
        .await?;
        let live: Vec<String> = rows
            .iter()
            .filter(|row| row.get::<String, _>("state") == "live")
            .map(|row| row.get("room_code"))
            .collect();
        let inside = match &self.video {
            Some(video) if !live.is_empty() => video.headcounts(&live).await,
            _ => Default::default(),
        };
        let drop_ins: Vec<Value> = rows
            .iter()
            .map(|row| {
                let id: Uuid = row.get("id");
                let joined_now: Vec<_> = members.iter().filter(|member| member.get::<Uuid, _>("open_id") == id).collect();
                let joined = joined_now.iter().any(|member| member.get::<bool, _>("me"));
                let is_host: bool = row.get("is_host");
                let code: String = row.get("room_code");
                json!({
                    "openId": id,
                    "title": row.get::<String, _>("title"),
                    "about": row.get::<String, _>("about"),
                    "language": row.get::<String, _>("language"),
                    "startsAt": row.get::<String, _>("starts_at"),
                    "endsAt": row.get::<String, _>("ends_at"),
                    "state": row.get::<String, _>("state"),
                    "host": first_name(row.get::<Option<String>, _>("name").as_deref()),
                    "people": joined_now.iter().map(|member| first_name(member.get::<Option<String>, _>("name").as_deref())).collect::<Vec<_>>(),
                    "spotsLeft": (MAX_PEOPLE as usize - 1).saturating_sub(joined_now.len()),
                    "isHost": is_host,
                    "joined": joined,
                    "inCall": inside.get(&code),
                    "code": (is_host || joined).then_some(code),
                })
            })
            .collect();
        Ok(json!({"dropIns": drop_ins}))
    }

    pub async fn host(&self, account: Uuid, new: NewOpen, once: &str) -> Result<Value> {
        let (title, about, language) = (new.title.trim(), new.about.trim(), new.language.trim());
        if !(3..=MAX_TITLE).contains(&title.chars().count()) {
            return Err(bad("Give it a title of 3 to 80 characters"));
        }
        if about.chars().count() > MAX_ABOUT || language.chars().count() > 40 {
            return Err(bad("That is too long"));
        }
        let when = new.starts_at.trim();
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 22))")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let made: Option<(Uuid, String)> = sqlx::query_as("SELECT id, room_code FROM core.gather_open WHERE host_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some((id, code)) = made {
            return Ok(json!({"openId": id, "code": code}));
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.gather_open WHERE host_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= HOSTED_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "You can host five a day. Try again tomorrow".into()));
        }
        let starts: Option<String> = sqlx::query_scalar(
            "SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') FROM (
                 SELECT CASE WHEN $1 = 'now' THEN now() WHEN pg_input_is_valid($1, 'timestamptz') THEN $1::timestamptz END AS at) t
             WHERE at BETWEEN now() - interval '1 minute' AND now() + interval '14 days'",
        )
        .bind(when)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(starts) = starts else {
            return Err(bad("Pick a time in the next 14 days, such as 2026-12-08T14:00:00Z"));
        };
        let id = Uuid::new_v4();
        let code = new_room(&mut tx, account, &format!("open:{id}")).await?;
        sqlx::query(
            "INSERT INTO core.gather_open (id, host_id, title, about, language, starts_at, minutes, room_code, once)
             VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7, $8, $9)",
        )
        .bind(id)
        .bind(account)
        .bind(title)
        .bind(about)
        .bind(language)
        .bind(starts)
        .bind(matching::MEETING_MINUTES as i32)
        .bind(&code)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(json!({"openId": id, "code": code}))
    }

    /// `join`, `leave` for good, or (host only) `cancel`.
    pub async fn change_open(&self, account: Uuid, id: Uuid, change: &str) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(&format!(
            "SELECT o.host_id, o.room_code, {STATE} AS state,
                    EXISTS (SELECT 1 FROM core.block b WHERE (b.blocker_id = $2 AND b.blocked_id = o.host_id) OR (b.blocker_id = o.host_id AND b.blocked_id = $2)) AS blocked
             FROM core.gather_open o WHERE o.id = $1 AND o.status = 'open' FOR UPDATE"
        ))
        .bind(id)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(gone)?;
        let is_host = row.get::<Uuid, _>("host_id") == account;
        let code: String = row.get("room_code");
        match change {
            "cancel" if is_host => {
                sqlx::query("UPDATE core.gather_open SET status = 'cancelled' WHERE id = $1")
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
            "cancel" => return Err(gone()),
            "leave" => {
                sqlx::query("DELETE FROM core.gather_open_member WHERE open_id = $1 AND account_id = $2")
                    .bind(id)
                    .bind(account)
                    .execute(&mut *tx)
                    .await?;
            }
            "join" => {
                if is_host {
                    return Err(refused("You are hosting this one"));
                }
                if row.get::<bool, _>("blocked") {
                    return Err(gone());
                }
                if row.get::<String, _>("state") == "over" {
                    return Err(refused("This drop-in has ended"));
                }
                // Seats held too long go back before counting.
                sqlx::query("DELETE FROM core.gather_open_member WHERE open_id = $1 AND left_at <= now() - make_interval(secs => $2)")
                    .bind(id)
                    .bind(HOLD_SECONDS as f64)
                    .execute(&mut *tx)
                    .await?;
                let back = sqlx::query("UPDATE core.gather_open_member SET left_at = NULL WHERE open_id = $1 AND account_id = $2")
                    .bind(id)
                    .bind(account)
                    .execute(&mut *tx)
                    .await?;
                if back.rows_affected() == 0 {
                    let others: i64 = sqlx::query_scalar("SELECT count(*) FROM core.gather_open_member WHERE open_id = $1")
                        .bind(id)
                        .fetch_one(&mut *tx)
                        .await?;
                    if others + 1 >= i64::from(MAX_PEOPLE) {
                        return Err(refused("It filled up. Try another, or host your own"));
                    }
                    sqlx::query("INSERT INTO core.gather_open_member (open_id, account_id) VALUES ($1, $2)")
                        .bind(id)
                        .bind(account)
                        .execute(&mut *tx)
                        .await?;
                }
                tx.commit().await?;
                return Ok(json!({"joined": true, "code": code}));
            }
            _ => return Err(bad("Say join, leave or cancel")),
        }
        tx.commit().await?;
        Ok(json!({"joined": false}))
    }

    /// Someone in a drop-in left its call, or came back. Their seat is held for a while.
    pub async fn seat(&self, account: Uuid, code: &str, left: bool) -> Result<()> {
        sqlx::query(
            "UPDATE core.gather_open_member m SET left_at = CASE WHEN $3 THEN now() END FROM core.gather_open o
             WHERE o.id = m.open_id AND o.room_code = $2 AND m.account_id = $1",
        )
        .bind(account)
        .bind(code)
        .bind(left)
        .execute(&self.db)
        .await?;
        Ok(())
    }

    /// What this call is for Gather, only for the people who belong to it; `null` for everyone else.
    pub async fn room(&self, account: Uuid, code: &str) -> Result<Value> {
        let open = sqlx::query(&format!(
            "SELECT o.id, o.title, o.host_id = $1 AS is_host,
                    to_char((o.starts_at + make_interval(mins => o.minutes)) AT TIME ZONE 'UTC', {ISO}) AS ends_at
             FROM core.gather_open o WHERE o.room_code = $2 AND o.status = 'open'
               AND (o.host_id = $1 OR EXISTS (SELECT 1 FROM core.gather_open_member m WHERE m.open_id = o.id AND m.account_id = $1))"
        ))
        .bind(account)
        .bind(code)
        .fetch_optional(&self.db)
        .await?;
        if let Some(open) = open {
            let names: Vec<Option<String>> = sqlx::query_scalar(
                "SELECT u.name FROM public.\"user\" u WHERE u.id <> $1 AND u.id IN (
                     SELECT host_id FROM core.gather_open WHERE id = $2
                     UNION SELECT account_id FROM core.gather_open_member WHERE open_id = $2)",
            )
            .bind(account)
            .bind(open.get::<Uuid, _>("id"))
            .fetch_all(&self.db)
            .await?;
            return Ok(json!({
                "kind": "open",
                "openId": open.get::<Uuid, _>("id"),
                "title": open.get::<String, _>("title"),
                "isHost": open.get::<bool, _>("is_host"),
                "endsAt": open.get::<String, _>("ends_at"),
                "people": names.iter().map(|name| first_name(name.as_deref())).collect::<Vec<_>>(),
            }));
        }
        let meeting = sqlx::query(&format!(
            "SELECT 'now' AS kind, m.id, m.reason, to_char((m.created_at + interval '30 minutes') AT TIME ZONE 'UTC', {ISO}) AS ends_at,
                    CASE WHEN m.a_id = $1 THEN m.a_again ELSE m.b_again END AS again,
                    ARRAY[CASE WHEN m.a_id = $1 THEN m.b_id ELSE m.a_id END] AS others
             FROM core.gather_match m WHERE m.room_code = $2 AND (m.a_id = $1 OR m.b_id = $1)
             UNION ALL
             SELECT 'planned', g.id, g.reason, to_char((g.starts_at + make_interval(mins => g.minutes)) AT TIME ZONE 'UTC', {ISO}),
                    me.meet_again, ARRAY(SELECT account_id FROM core.gather_member o WHERE o.meeting_id = g.id AND o.account_id <> $1 AND o.response = 'accepted')
             FROM core.gather_meeting g JOIN core.gather_member me ON me.meeting_id = g.id AND me.account_id = $1
             WHERE g.room_code = $2 AND me.response = 'accepted'"
        ))
        .bind(account)
        .bind(code)
        .fetch_optional(&self.db)
        .await?;
        let Some(meeting) = meeting else { return Ok(Value::Null) };
        let names: Vec<Option<String>> = sqlx::query_scalar("SELECT name FROM public.\"user\" WHERE id = ANY($1)")
            .bind(meeting.get::<Vec<Uuid>, _>("others"))
            .fetch_all(&self.db)
            .await?;
        Ok(json!({
            "kind": meeting.get::<String, _>("kind"),
            "meetingId": meeting.get::<Uuid, _>("id"),
            "title": meeting.get::<String, _>("reason"),
            "endsAt": meeting.get::<String, _>("ends_at"),
            "meetAgain": meeting.get::<Option<bool>, _>("again"),
            "people": names.iter().map(|name| first_name(name.as_deref())).collect::<Vec<_>>(),
        }))
    }
}
