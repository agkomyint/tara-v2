//! The "meet someone now" queue. A person keeps their place by asking for the state every few seconds. Only one
//! matching runs at a time, so nobody is offered to two people. Time is the database's.
use serde::Serialize;
use sqlx::{PgConnection, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Gather, first_name, matching, meetings::avoided, new_room, profile, rules};

/// How the last look for a match went, for the person waiting. No names.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub looked: usize,
    /// The best fit among people who could still be matched.
    pub best: Option<usize>,
    pub bar: usize,
    pub bar_drops_in: Option<i64>,
    pub below_bar: usize,
    pub no_language: usize,
    pub avoided: usize,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Partner {
    /// First name only.
    pub name: String,
    pub topic: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "lowercase", rename_all_fields = "camelCase")]
pub enum State {
    Idle,
    Waiting {
        since: String,
        topic: String,
        /// Other people waiting now.
        others: i64,
        check: Check,
    },
    Found {
        partner: Partner,
        reason: String,
        ready_by: String,
        /// Whether this person already said yes.
        ready: bool,
    },
    /// Both said yes: join this call.
    Go {
        code: String,
    },
}

const ISO: &str = r#"'YYYY-MM-DD"T"HH24:MI:SS"Z"'"#;

impl Gather {
    /// Waits for someone, or changes the topic; whoever was already waiting keeps their place.
    pub async fn meet(&self, account: Uuid, topic: &str, languages: &[String]) -> Result<State> {
        let topic = topic.trim();
        let mut spoken: Vec<String> = Vec::new();
        for language in languages.iter().map(|language| language.trim().to_lowercase()) {
            if !language.is_empty() && language.chars().count() <= 40 && !spoken.contains(&language) {
                spoken.push(language);
            }
        }
        if topic.chars().count() > rules::MAX_TOPIC {
            return Err(bad("That topic is too long"));
        }
        if spoken.is_empty() || spoken.len() > rules::MAX_LANGUAGES {
            return Err(bad("Say one to six languages you speak"));
        }
        // A row left from an earlier visit starts over instead of replaying its match.
        sqlx::query("DELETE FROM core.gather_queue WHERE account_id = $1 AND heartbeat_at < now() - make_interval(secs => $2)")
            .bind(account)
            .bind(rules::HEARTBEAT_SECONDS as f64)
            .execute(&self.db)
            .await?;
        sqlx::query(
            "INSERT INTO core.gather_queue (account_id, topic, languages) VALUES ($1, $2, $3)
             ON CONFLICT (account_id) DO UPDATE SET topic = $2, languages = $3, heartbeat_at = now()",
        )
        .bind(account)
        .bind(topic)
        .bind(&spoken)
        .execute(&self.db)
        .await?;
        self.state(account).await
    }

    /// Where this person stands. Asking is also how they keep their place, and what finds them a match.
    pub async fn state(&self, account: Uuid) -> Result<State> {
        let mut tx = self.db.begin().await?;
        // Matching, answering and leaving take turns.
        lock(&mut tx).await?;
        sqlx::query("DELETE FROM core.gather_queue WHERE match_id IS NULL AND account_id <> $1 AND heartbeat_at < now() - make_interval(secs => $2)")
            .bind(account)
            .bind(rules::HEARTBEAT_SECONDS as f64)
            .execute(&mut *tx)
            .await?;
        let state = loop {
            let mine = sqlx::query(&format!(
                "UPDATE core.gather_queue SET heartbeat_at = now() WHERE account_id = $1
                 RETURNING topic, languages, match_id, to_char(joined_at AT TIME ZONE 'UTC', {ISO}) AS since,
                           extract(epoch FROM now() - joined_at)::bigint AS waited"
            ))
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?;
            let Some(mine) = mine else { break State::Idle };
            if let Some(id) = mine.get::<Option<Uuid>, _>("match_id") {
                match offer(&mut tx, account, id).await? {
                    Some(state) => break state,
                    // It ran out; look at the queue again.
                    None => {
                        settle(&mut tx, id, None).await?;
                        continue;
                    }
                }
            }
            let Some(check) = pair(&mut tx, account, &mine).await? else { continue };
            let others: i64 = sqlx::query_scalar("SELECT count(*) FROM core.gather_queue WHERE account_id <> $1 AND match_id IS NULL")
                .bind(account)
                .fetch_one(&mut *tx)
                .await?;
            break State::Waiting {
                since: mine.get("since"),
                topic: mine.get("topic"),
                others,
                check,
            };
        };
        tx.commit().await?;
        Ok(state)
    }

    /// Says yes to the match on offer. When both have, there is a call.
    pub async fn ready(&self, account: Uuid) -> Result<State> {
        let mut tx = self.db.begin().await?;
        lock(&mut tx).await?;
        let changed: Option<(Uuid, bool, bool, Uuid)> = sqlx::query_as(
            "UPDATE core.gather_match m SET a_ready = m.a_ready OR m.a_id = $1, b_ready = m.b_ready OR m.b_id = $1,
                 a_ready_at = CASE WHEN m.a_id = $1 THEN coalesce(m.a_ready_at, now()) ELSE m.a_ready_at END,
                 b_ready_at = CASE WHEN m.b_id = $1 THEN coalesce(m.b_ready_at, now()) ELSE m.b_ready_at END
             FROM core.gather_queue q
             WHERE q.account_id = $1 AND q.match_id = m.id AND NOT m.closed AND m.room_code IS NULL AND m.ready_by > now()
             RETURNING m.id, m.a_ready, m.b_ready, m.a_id",
        )
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((id, a, b, first)) = changed else {
            return Err(Error(StatusCode::CONFLICT, "That match is gone".into()));
        };
        if a && b {
            let code = new_room(&mut tx, first, &format!("match:{id}")).await?;
            sqlx::query("UPDATE core.gather_match SET room_code = $2 WHERE id = $1")
                .bind(id)
                .bind(code)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        self.state(account).await
    }

    /// Stops waiting. Leaving a match on offer turns it down; the other person goes on waiting.
    pub async fn leave(&self, account: Uuid) -> Result<State> {
        let mut tx = self.db.begin().await?;
        lock(&mut tx).await?;
        let offered: Option<Uuid> = sqlx::query_scalar("SELECT match_id FROM core.gather_queue WHERE account_id = $1")
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?
            .flatten();
        if let Some(id) = offered {
            sqlx::query("UPDATE core.gather_match SET passed_by = $2 WHERE id = $1 AND room_code IS NULL AND NOT closed")
                .bind(id)
                .bind(account)
                .execute(&mut *tx)
                .await?;
            settle(&mut tx, id, Some(account)).await?;
        }
        sqlx::query("DELETE FROM core.gather_queue WHERE account_id = $1")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(State::Idle)
    }
}

async fn lock(tx: &mut PgConnection) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(714702903200)").execute(tx).await?;
    Ok(())
}

/// What the match this person is in looks like to them, or `None` when it can no longer go ahead.
async fn offer(tx: &mut PgConnection, account: Uuid, id: Uuid) -> Result<Option<State>> {
    let row = sqlx::query(&format!(
        "SELECT m.room_code, m.reason, to_char(m.ready_by AT TIME ZONE 'UTC', {ISO}) AS ready_by,
                NOT m.closed AND m.ready_by > now() AS open,
                CASE WHEN m.a_id = $2 THEN m.a_ready ELSE m.b_ready END AS ready,
                u.name, q.topic
         FROM core.gather_match m
         JOIN public.\"user\" u ON u.id = CASE WHEN m.a_id = $2 THEN m.b_id ELSE m.a_id END
         LEFT JOIN core.gather_queue q ON q.account_id = u.id AND q.match_id = m.id
         WHERE m.id = $1"
    ))
    .bind(id)
    .bind(account)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(code) = row.get::<Option<String>, _>("room_code") {
        sqlx::query("DELETE FROM core.gather_queue WHERE account_id = $1")
            .bind(account)
            .execute(tx)
            .await?;
        return Ok(Some(State::Go { code }));
    }
    Ok(row.get::<bool, _>("open").then(|| State::Found {
        partner: Partner {
            name: first_name(row.get::<Option<String>, _>("name").as_deref()),
            topic: row.get::<Option<String>, _>("topic").unwrap_or_default(),
        },
        reason: row.get("reason"),
        ready_by: row.get("ready_by"),
        ready: row.get("ready"),
    }))
}

/// Ends a match that will not happen: whoever said yes goes back to waiting in their old place, the others leave.
async fn settle(tx: &mut PgConnection, id: Uuid, leaver: Option<Uuid>) -> Result<()> {
    sqlx::query("UPDATE core.gather_match SET closed = true WHERE id = $1 AND room_code IS NULL")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE core.gather_queue q SET match_id = NULL, heartbeat_at = now() FROM core.gather_match m
         WHERE m.id = $1 AND q.match_id = m.id AND q.account_id IS DISTINCT FROM $2
           AND CASE WHEN q.account_id = m.a_id THEN m.a_ready ELSE m.b_ready END",
    )
    .bind(id)
    .bind(leaver)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM core.gather_queue WHERE match_id = $1").bind(id).execute(tx).await?;
    Ok(())
}

/// Offers this waiting person the best fit that clears the bar. `None` when someone was offered; otherwise how the
/// look went.
async fn pair(tx: &mut PgConnection, account: Uuid, mine: &PgRow) -> Result<Option<Check>> {
    let (topic, languages): (String, Vec<String>) = (mine.get("topic"), mine.get("languages"));
    let waited: i64 = mine.get("waited");
    let me = sqlx::query(&format!("SELECT {} FROM core.gather_profile p WHERE p.account_id = $1", profile::ABOUT))
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .map(|row| profile::about(&row))
        .unwrap_or_default();
    let waiting = sqlx::query(&format!(
        "SELECT q.account_id, q.topic, q.languages, extract(epoch FROM now() - q.joined_at)::bigint AS waited, {about},
                {avoided} AS avoided
         FROM core.gather_queue q LEFT JOIN core.gather_profile p ON p.account_id = q.account_id
         WHERE q.account_id <> $1 AND q.match_id IS NULL
         ORDER BY q.joined_at LIMIT 200",
        about = profile::ABOUT,
        avoided = avoided("$1", "q.account_id", "$2")
    ))
    .bind(account)
    .bind(matching::REMATCH_DAYS)
    .fetch_all(&mut *tx)
    .await?;

    let mut check = Check {
        looked: waiting.len(),
        bar: matching::min_score(waited),
        bar_drops_in: matching::next_bar_drop(waited),
        ..Check::default()
    };
    // Longest waiting first, so only a strictly better score replaces the pick.
    let mut pick: Option<(usize, Vec<String>, String, Uuid)> = None;
    for other in &waiting {
        let theirs: Vec<String> = other.get("languages");
        let language = matching::shared_language(&[&languages, &theirs]).cloned();
        let (score, shared) = matching::live_fit(&me, &topic, &profile::about(other), other.get("topic"));
        let bar = matching::min_score(waited.max(other.get("waited")));
        let verdict = matching::verdict(other.get("avoided"), language.is_some(), score, bar);
        match verdict {
            matching::Verdict::Avoided => check.avoided += 1,
            matching::Verdict::NoLanguage => check.no_language += 1,
            matching::Verdict::BelowBar => check.below_bar += 1,
            matching::Verdict::Match => {}
        }
        if matches!(verdict, matching::Verdict::Match | matching::Verdict::BelowBar) && check.best.is_none_or(|best| score > best) {
            check.best = Some(score);
            check.bar = bar;
        }
        if verdict == matching::Verdict::Match && pick.as_ref().is_none_or(|(best, ..)| score > *best) {
            pick = Some((score, shared, language.unwrap_or_default(), other.get("account_id")));
        }
    }
    let Some((_, shared, language, partner)) = pick else { return Ok(Some(check)) };
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.gather_match (id, a_id, b_id, reason, ready_by) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))")
        .bind(id)
        .bind(account)
        .bind(partner)
        .bind(matching::live_reason(&shared, &language))
        .bind(rules::READY_SECONDS as f64)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE core.gather_queue SET match_id = $1, heartbeat_at = now() WHERE account_id IN ($2, $3)")
        .bind(id)
        .bind(account)
        .bind(partner)
        .execute(tx)
        .await?;
    Ok(None)
}
