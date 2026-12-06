//! The daily round, answering a proposal, "meet again" and the circle it makes.
use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};
use sqlx::{PgConnection, Row as _};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use crate::{Gather, first_name, matching, new_room, profile};

/// A proposal waits this long for answers, and never past two hours before it starts.
const ANSWER_HOURS: i64 = 48;
const ISO: &str = r#"'YYYY-MM-DD"T"HH24:MI:SS"Z"'"#;
const AGENDA: &str = "1. Introduce yourselves and what you are working on.\n2. Say what you need and what you can offer.\n3. Agree on one next step.";

/// Never matched: blocked either way, or met or offered lately. `me` and `other` are SQL for the two account ids and
/// `days` for the number of days.
pub(crate) fn avoided(me: &str, other: &str, days: &str) -> String {
    format!(
        "(EXISTS (SELECT 1 FROM core.block b WHERE (b.blocker_id = {me} AND b.blocked_id = {other}) OR (b.blocker_id = {other} AND b.blocked_id = {me}))
          OR EXISTS (SELECT 1 FROM core.gather_match h WHERE h.created_at > now() - make_interval(days => {days})
              AND ((h.a_id = {me} AND h.b_id = {other}) OR (h.a_id = {other} AND h.b_id = {me})))
          OR EXISTS (SELECT 1 FROM core.gather_member mine JOIN core.gather_member theirs ON theirs.meeting_id = mine.meeting_id
              JOIN core.gather_meeting g ON g.id = mine.meeting_id
              WHERE mine.account_id = {me} AND theirs.account_id = {other} AND g.created_at > now() - make_interval(days => {days})))"
    )
}

pub(crate) async fn round_lock(tx: &mut PgConnection) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(714702903201)").execute(tx).await?;
    Ok(())
}

/// What a round did.
#[derive(Debug, Default, PartialEq, serde::Serialize)]
pub struct Round {
    pub proposed: usize,
    pub closed: usize,
    pub candidates: usize,
}

fn intro(name: &str, working_on: &str, can_help: &str) -> String {
    let working_on = if working_on.is_empty() { "something new" } else { working_on };
    format!("{name}: working on {working_on}; can help with {can_help}.")
}

fn reason(shared: &[String]) -> String {
    let about = shared.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
    let about = if about.is_empty() { "what you are building".to_string() } else { about };
    format!("You share an interest in {about}, and each of you can help with what another is looking for.")
}

/// A proposal past its answer time goes ahead with whoever accepted, if at least two did.
async fn close_expired(tx: &mut PgConnection) -> Result<usize> {
    let expired: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM core.gather_meeting WHERE status = 'proposed' AND respond_by <= now() FOR UPDATE")
        .fetch_all(&mut *tx)
        .await?;
    for id in &expired {
        sqlx::query("UPDATE core.gather_member SET response = 'declined' WHERE meeting_id = $1 AND response = 'pending'")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        apply(tx, *id).await?;
    }
    Ok(expired.len())
}

/// Moves a proposal on once its answers allow it. A confirmed meeting gets its own call.
async fn apply(tx: &mut PgConnection, id: Uuid) -> Result<()> {
    let members: Vec<(Uuid, String)> = sqlx::query_as("SELECT account_id, response FROM core.gather_member WHERE meeting_id = $1 ORDER BY account_id")
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
    let status = matching::settle(members.iter().map(|(_, response)| response.as_str()));
    if status == "proposed" {
        return Ok(());
    }
    let code = match (status, members.iter().find(|(_, response)| response == "accepted")) {
        ("confirmed", Some((first, _))) => Some(new_room(tx, *first, &format!("meeting:{id}")).await?),
        _ => None,
    };
    sqlx::query("UPDATE core.gather_meeting SET status = $2, room_code = $3 WHERE id = $1")
        .bind(id)
        .bind(status)
        .bind(code)
        .execute(tx)
        .await?;
    Ok(())
}

/// Every half-hour start a round may offer, from tomorrow for a week, as each time zone sees it.
async fn starts(tx: &mut PgConnection, zones: &[String]) -> Result<HashMap<String, Vec<matching::Local>>> {
    let rows = sqlx::query(
        "SELECT z.name, extract(epoch FROM s.at)::bigint AS at, extract(dow FROM s.at AT TIME ZONE z.name)::int AS day,
                (extract(hour FROM s.at AT TIME ZONE z.name) * 60 + extract(minute FROM s.at AT TIME ZONE z.name))::int AS minute
         FROM unnest($1::text[]) AS z(name)
         CROSS JOIN generate_series(
             to_timestamp(ceil(extract(epoch FROM now() + interval '24 hours') / 1800) * 1800),
             now() + interval '7 days', interval '30 minutes') AS s(at)
         ORDER BY z.name, s.at",
    )
    .bind(zones)
    .fetch_all(tx)
    .await?;
    let mut times: HashMap<String, Vec<matching::Local>> = HashMap::new();
    for row in rows {
        times.entry(row.get("name")).or_default().push(matching::Local {
            at: row.get("at"),
            day: row.get::<i32, _>("day") as u32,
            minute: i64::from(row.get::<i32, _>("minute")),
        });
    }
    Ok(times)
}

/// Proposes meetings to everyone who opted in. Safe to run again: whoever has an open proposal or a full week is skipped.
async fn propose_round(tx: &mut PgConnection) -> Result<Round> {
    let closed = close_expired(tx).await?;
    let rows = sqlx::query(&format!(
        "SELECT p.account_id, u.name, p.languages, p.timezone, p.availability, p.group_preference, {about},
                CASE WHEN EXISTS (SELECT 1 FROM core.gather_member m JOIN core.gather_meeting g ON g.id = m.meeting_id
                          WHERE m.account_id = p.account_id AND g.status = 'proposed') THEN 0
                     ELSE p.per_week - (SELECT count(*) FROM core.gather_member m JOIN core.gather_meeting g ON g.id = m.meeting_id
                          WHERE m.account_id = p.account_id AND g.status <> 'cancelled'
                            AND g.starts_at >= now() - interval '7 days' AND g.starts_at < now() + interval '7 days') END AS room
         FROM core.gather_profile p
         JOIN core.account a ON a.id = p.account_id
         JOIN public.\"user\" u ON u.id = p.account_id
         WHERE p.opted_in AND a.active
         ORDER BY p.updated_at LIMIT 2000",
        about = profile::ABOUT
    ))
    .fetch_all(&mut *tx)
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.get("account_id")).collect();
    let mut avoid: HashMap<Uuid, HashSet<Uuid>> = HashMap::new();
    let pairs: Vec<(Uuid, Uuid)> = sqlx::query_as(&format!(
        "SELECT x.id, y.id FROM unnest($1::uuid[]) AS x(id) JOIN unnest($1::uuid[]) AS y(id) ON x.id < y.id WHERE {}",
        avoided("x.id", "y.id", "$2")
    ))
    .bind(&ids)
    .bind(matching::REMATCH_DAYS)
    .fetch_all(&mut *tx)
    .await?;
    for (a, b) in pairs {
        avoid.entry(a).or_default().insert(b);
        avoid.entry(b).or_default().insert(a);
    }
    let candidates: Vec<matching::Candidate> = rows
        .iter()
        .map(|row| {
            let id: Uuid = row.get("account_id");
            matching::Candidate {
                id,
                about: profile::about(row),
                languages: row.get("languages"),
                timezone: row.get("timezone"),
                availability: row.get::<sqlx::types::Json<Vec<matching::Slot>>, _>("availability").0,
                group: matching::Group::parse(row.get("group_preference")),
                room: row.get("room"),
                avoid: avoid.remove(&id).unwrap_or_default(),
            }
        })
        .collect();
    let mut zones: Vec<String> = candidates.iter().map(|person| person.timezone.clone()).collect();
    zones.sort();
    zones.dedup();
    let times = starts(tx, &zones).await?;
    let plans = matching::propose(&candidates, &times);
    let names: HashMap<Uuid, String> = rows
        .iter()
        .map(|row| (row.get("account_id"), first_name(row.get::<Option<String>, _>("name").as_deref())))
        .collect();
    let by_id: HashMap<Uuid, &matching::Candidate> = candidates.iter().map(|person| (person.id, person)).collect();
    for plan in &plans {
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO core.gather_meeting (id, starts_at, minutes, reason, agenda, respond_by)
             VALUES ($1, to_timestamp($2), $3, $4, $5,
                     least(now() + make_interval(hours => $6), to_timestamp($2) - interval '2 hours'))",
        )
        .bind(id)
        .bind(plan.starts_at as f64)
        .bind(matching::MEETING_MINUTES as i32)
        .bind(reason(&plan.shared))
        .bind(AGENDA)
        .bind(ANSWER_HOURS as i32)
        .execute(&mut *tx)
        .await?;
        for person in &plan.people {
            let about = &by_id[person].about;
            sqlx::query("INSERT INTO core.gather_member (meeting_id, account_id, intro) VALUES ($1, $2, $3)")
                .bind(id)
                .bind(person)
                .bind(intro(&names[person], &about.working_on, &about.can_help))
                .execute(&mut *tx)
                .await?;
        }
    }
    Ok(Round {
        proposed: plans.len(),
        closed,
        candidates: candidates.len(),
    })
}

fn not_found() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such meeting".into())
}

fn conflict(message: &str) -> Error {
    Error(StatusCode::CONFLICT, message.into())
}

impl Gather {
    /// One matching round, now.
    pub async fn round(&self) -> Result<Round> {
        let mut tx = self.db.begin().await?;
        round_lock(&mut tx).await?;
        let round = propose_round(&mut tx).await?;
        tx.commit().await?;
        Ok(round)
    }

    /// Called often: closes proposals nobody answered, and runs the day's round if no copy of the core has yet.
    pub async fn tick(&self) -> Result<Option<Round>> {
        let mut tx = self.db.begin().await?;
        round_lock(&mut tx).await?;
        let first: Option<bool> =
            sqlx::query_scalar("INSERT INTO core.gather_round (day) VALUES ((now() AT TIME ZONE 'UTC')::date) ON CONFLICT DO NOTHING RETURNING true")
                .fetch_optional(&mut *tx)
                .await?;
        let round = if first.is_some() {
            Some(propose_round(&mut tx).await?)
        } else {
            close_expired(&mut tx).await?;
            None
        };
        tx.commit().await?;
        Ok(round)
    }

    /// `accept` or `decline` a proposal; after a call, `again` or `not_again`.
    pub async fn answer(&self, account: Uuid, meeting: Uuid, answer: &str) -> Result<()> {
        let again = match answer {
            "again" => Some(true),
            "not_again" => Some(false),
            "accept" | "decline" => None,
            _ => return Err(tara_db::bad("Answer accept, decline, again or not_again")),
        };
        let mut tx = self.db.begin().await?;
        let planned = sqlx::query(
            "SELECT g.status, g.respond_by > now() AS open, g.starts_at + make_interval(mins => g.minutes) <= now() AS ended, m.response
             FROM core.gather_meeting g JOIN core.gather_member m ON m.meeting_id = g.id
             WHERE g.id = $1 AND m.account_id = $2 FOR UPDATE OF g",
        )
        .bind(meeting)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(planned) = planned else {
            // A live match: only "meet again" is asked, once it has a call.
            let Some(again) = again else { return Err(not_found()) };
            let changed = sqlx::query(
                "UPDATE core.gather_match SET a_again = CASE WHEN a_id = $2 THEN $3 ELSE a_again END,
                     b_again = CASE WHEN b_id = $2 THEN $3 ELSE b_again END
                 WHERE id = $1 AND room_code IS NOT NULL AND (a_id = $2 OR b_id = $2)",
            )
            .bind(meeting)
            .bind(account)
            .bind(again)
            .execute(&mut *tx)
            .await?;
            if changed.rows_affected() == 0 {
                return Err(not_found());
            }
            tx.commit().await?;
            return Ok(());
        };
        let status: String = planned.get("status");
        match again {
            Some(again) => {
                if status != "confirmed" || planned.get::<String, _>("response") != "accepted" || !planned.get::<bool, _>("ended") {
                    return Err(conflict("You can answer this after the meeting"));
                }
                sqlx::query("UPDATE core.gather_member SET meet_again = $3 WHERE meeting_id = $1 AND account_id = $2")
                    .bind(meeting)
                    .bind(account)
                    .bind(again)
                    .execute(&mut *tx)
                    .await?;
            }
            None => {
                if status != "proposed" || !planned.get::<bool, _>("open") {
                    return Err(conflict("This proposal is closed"));
                }
                sqlx::query("UPDATE core.gather_member SET response = $3, responded_at = now() WHERE meeting_id = $1 AND account_id = $2")
                    .bind(meeting)
                    .bind(account)
                    .bind(if answer == "accept" { "accepted" } else { "declined" })
                    .execute(&mut *tx)
                    .await?;
                apply(&mut tx, meeting).await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    /// The caller's meetings, newest first: the round's, and live matches that became a call. First names only.
    pub async fn meetings(&self, account: Uuid) -> Result<Value> {
        let planned = sqlx::query(&format!(
            "SELECT g.id, g.status, g.reason, g.agenda, g.minutes, g.room_code, m.response, m.meet_again,
                    to_char(g.starts_at AT TIME ZONE 'UTC', {ISO}) AS starts_at,
                    to_char(g.respond_by AT TIME ZONE 'UTC', {ISO}) AS respond_by,
                    g.starts_at + make_interval(mins => g.minutes) <= now() AS ended
             FROM core.gather_member m JOIN core.gather_meeting g ON g.id = m.meeting_id
             WHERE m.account_id = $1 ORDER BY g.starts_at DESC LIMIT 50"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let ids: Vec<Uuid> = planned.iter().map(|row| row.get("id")).collect();
        let others = sqlx::query(
            "SELECT m.meeting_id, m.intro, m.response, u.name, p.working_on, p.can_help
             FROM core.gather_member m JOIN public.\"user\" u ON u.id = m.account_id
             LEFT JOIN core.gather_profile p ON p.account_id = m.account_id
             WHERE m.meeting_id = ANY($1) AND m.account_id <> $2",
        )
        .bind(&ids)
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let meetings: Vec<Value> = planned
            .iter()
            .map(|row| {
                let id: Uuid = row.get("id");
                let status: String = row.get("status");
                let confirmed = status == "confirmed";
                let people: Vec<Value> = others
                    .iter()
                    .filter(|other| other.get::<Uuid, _>("meeting_id") == id && (!confirmed || other.get::<String, _>("response") == "accepted"))
                    .map(|other| {
                        json!({
                            "name": first_name(other.get::<Option<String>, _>("name").as_deref()),
                            "intro": other.get::<String, _>("intro"),
                            "workingOn": other.get::<Option<String>, _>("working_on").unwrap_or_default(),
                            "canHelp": other.get::<Option<String>, _>("can_help").unwrap_or_default(),
                            "response": other.get::<String, _>("response"),
                        })
                    })
                    .collect();
                let response: String = row.get("response");
                json!({
                    "meetingId": id,
                    "startsAt": row.get::<String, _>("starts_at"),
                    "minutes": row.get::<i32, _>("minutes"),
                    "reason": row.get::<String, _>("reason"),
                    "agenda": row.get::<String, _>("agenda"),
                    "status": status,
                    "respondBy": row.get::<String, _>("respond_by"),
                    "code": row.get::<Option<String>, _>("room_code").filter(|_| confirmed && response == "accepted"),
                    "myResponse": response,
                    "meetAgain": row.get::<Option<bool>, _>("meet_again"),
                    "canSayAgain": confirmed && response == "accepted" && row.get::<bool, _>("ended"),
                    "people": people,
                })
            })
            .collect();
        let live: Vec<Value> = sqlx::query(&format!(
            "SELECT m.id, m.reason, CASE WHEN m.a_id = $1 THEN m.a_again ELSE m.b_again END AS again, u.name,
                    to_char(m.created_at AT TIME ZONE 'UTC', {ISO}) AS at
             FROM core.gather_match m JOIN public.\"user\" u ON u.id = CASE WHEN m.a_id = $1 THEN m.b_id ELSE m.a_id END
             WHERE (m.a_id = $1 OR m.b_id = $1) AND m.room_code IS NOT NULL ORDER BY m.created_at DESC LIMIT 20"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?
        .iter()
        .map(|row| {
            json!({
                "meetingId": row.get::<Uuid, _>("id"),
                "at": row.get::<String, _>("at"),
                "name": first_name(row.get::<Option<String>, _>("name").as_deref()),
                "reason": row.get::<String, _>("reason"),
                "meetAgain": row.get::<Option<bool>, _>("again"),
            })
        })
        .collect();
        Ok(json!({"meetings": meetings, "live": live}))
    }

    /// People who, after the same call, both said they would meet again.
    pub async fn circle(&self, account: Uuid) -> Result<Value> {
        let rows = sqlx::query(&format!(
            "WITH met AS (
                 SELECT CASE WHEN a_id = $1 THEN b_id ELSE a_id END AS other, created_at AS at FROM core.gather_match
                 WHERE (a_id = $1 OR b_id = $1) AND room_code IS NOT NULL AND a_again AND b_again
                 UNION ALL
                 SELECT o.account_id, g.starts_at FROM core.gather_member me
                 JOIN core.gather_member o ON o.meeting_id = me.meeting_id AND o.account_id <> me.account_id
                 JOIN core.gather_meeting g ON g.id = me.meeting_id
                 WHERE me.account_id = $1 AND me.meet_again AND o.meet_again AND g.status = 'confirmed')
             SELECT u.name, p.working_on, p.can_help, count(*) AS times, to_char(max(met.at) AT TIME ZONE 'UTC', {ISO}) AS last_met
             FROM met JOIN public.\"user\" u ON u.id = met.other
             LEFT JOIN core.gather_profile p ON p.account_id = met.other
             WHERE NOT EXISTS (SELECT 1 FROM core.block b WHERE (b.blocker_id = $1 AND b.blocked_id = met.other) OR (b.blocker_id = met.other AND b.blocked_id = $1))
             GROUP BY met.other, u.name, p.working_on, p.can_help ORDER BY max(met.at) DESC LIMIT 200"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let people: Vec<Value> = rows
            .iter()
            .map(|row| {
                json!({
                    "name": first_name(row.get::<Option<String>, _>("name").as_deref()),
                    "workingOn": row.get::<Option<String>, _>("working_on").unwrap_or_default(),
                    "canHelp": row.get::<Option<String>, _>("can_help").unwrap_or_default(),
                    "metTimes": row.get::<i64, _>("times"),
                    "lastMet": row.get::<String, _>("last_met"),
                })
            })
            .collect();
        Ok(json!({"people": people}))
    }
}
