//! What staff see of matching: who is waiting, why each pair did or did not match, the latest matches and two weeks of
//! numbers. For HQ only: never an action, so no model and no member can ask for it.
use serde_json::{Value, json};
use sqlx::Row as _;
use tara_db::Result;
use uuid::Uuid;

use crate::{Gather, matching, meetings::avoided, profile};

const PAIRS: usize = 100;
const ISO: &str = r#"'YYYY-MM-DD"T"HH24:MI:SS"Z"'"#;

/// Matches of the last 14 days, live and planned alike: one row each, with its answers.
const WINDOW: &str = "WITH m AS (
    SELECT 'live' AS kind, id, created_at,
           CASE WHEN room_code IS NOT NULL THEN 'confirmed' WHEN closed OR ready_by <= now() THEN 'cancelled' ELSE 'open' END AS status
    FROM core.gather_match WHERE created_at > now() - interval '14 days'
    UNION ALL
    SELECT 'round', id, created_at, CASE status WHEN 'proposed' THEN 'open' ELSE status END
    FROM core.gather_meeting WHERE created_at > now() - interval '14 days'),
 a AS (
    SELECT 'live' AS kind, CASE WHEN s.ready THEN 'accepted' WHEN h.passed_by = s.who THEN 'declined'
               WHEN h.closed OR h.ready_by <= now() THEN 'noAnswer' END AS answer,
           extract(epoch FROM s.at - h.created_at) AS seconds, s.again
    FROM core.gather_match h
    CROSS JOIN LATERAL (VALUES (h.a_id, h.a_ready, h.a_ready_at, h.a_again), (h.b_id, h.b_ready, h.b_ready_at, h.b_again)) AS s(who, ready, at, again)
    WHERE h.created_at > now() - interval '14 days'
    UNION ALL
    SELECT 'round', CASE WHEN p.response = 'accepted' THEN 'accepted' WHEN p.responded_at IS NOT NULL THEN 'declined'
               WHEN g.status <> 'proposed' THEN 'noAnswer' END,
           extract(epoch FROM p.responded_at - g.created_at), p.meet_again
    FROM core.gather_member p JOIN core.gather_meeting g ON g.id = p.meeting_id
    WHERE g.created_at > now() - interval '14 days')";

fn tally(kind: &str) -> String {
    format!(
        "(SELECT jsonb_build_object(
            'matches', count(*), 'confirmed', count(*) FILTER (WHERE status = 'confirmed'),
            'cancelled', count(*) FILTER (WHERE status = 'cancelled'), 'open', count(*) FILTER (WHERE status = 'open'),
            'confirmRate', round(100.0 * count(*) FILTER (WHERE status = 'confirmed') / nullif(count(*) FILTER (WHERE status <> 'open'), 0)))
          FROM m WHERE kind = '{kind}')
         || (SELECT jsonb_build_object(
            'answers', jsonb_build_object('accepted', count(*) FILTER (WHERE answer = 'accepted'),
                'declined', count(*) FILTER (WHERE answer = 'declined'), 'noAnswer', count(*) FILTER (WHERE answer = 'noAnswer')),
            'medianAnswerSeconds', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds::float8)),
            'meetAgain', jsonb_build_object('yes', count(*) FILTER (WHERE again), 'no', count(*) FILTER (WHERE NOT again)))
          FROM a WHERE kind = '{kind}')"
    )
}

impl Gather {
    /// Everything on HQ's Gather page.
    pub async fn inspect(&self) -> Result<Value> {
        let queue = sqlx::query(&format!(
            "SELECT q.account_id, u.name, q.topic, q.languages, q.match_id IS NOT NULL AS matched,
                    extract(epoch FROM now() - q.joined_at)::bigint AS waited, {about},
                    to_char(q.joined_at AT TIME ZONE 'UTC', {ISO}) AS joined_at
             FROM core.gather_queue q JOIN public.\"user\" u ON u.id = q.account_id
             LEFT JOIN core.gather_profile p ON p.account_id = q.account_id
             WHERE q.heartbeat_at > now() - interval '30 seconds' OR q.match_id IS NOT NULL
             ORDER BY q.joined_at LIMIT 200",
            about = profile::ABOUT
        ))
        .fetch_all(&self.db)
        .await?;
        let waiting: Vec<_> = queue.iter().filter(|row| !row.get::<bool, _>("matched")).collect();
        let ids: Vec<Uuid> = waiting.iter().map(|row| row.get("account_id")).collect();
        let apart: Vec<(Uuid, Uuid)> = sqlx::query_as(&format!(
            "SELECT x.id, y.id FROM unnest($1::uuid[]) AS x(id) JOIN unnest($1::uuid[]) AS y(id) ON x.id <> y.id WHERE {}",
            avoided("x.id", "y.id", "$2")
        ))
        .bind(&ids)
        .bind(matching::REMATCH_DAYS)
        .fetch_all(&self.db)
        .await?;
        let mut pairs: Vec<(bool, usize, Value)> = Vec::new();
        for (index, a) in waiting.iter().enumerate() {
            for b in &waiting[index + 1..] {
                let (mine, theirs): (Vec<String>, Vec<String>) = (a.get("languages"), b.get("languages"));
                let language = matching::shared_language(&[&mine, &theirs]).cloned();
                let (score, shared) = matching::live_fit(&profile::about(a), a.get("topic"), &profile::about(b), b.get("topic"));
                let bar = matching::min_score(a.get::<i64, _>("waited").max(b.get("waited")));
                let (first, second): (Uuid, Uuid) = (a.get("account_id"), b.get("account_id"));
                let verdict = matching::verdict(apart.contains(&(first, second)), language.is_some(), score, bar);
                pairs.push((
                    verdict == matching::Verdict::Match,
                    score,
                    json!({
                        "a": a.get::<String, _>("name"), "b": b.get::<String, _>("name"),
                        "score": score, "bar": bar, "verdict": verdict, "shared": shared, "language": language,
                    }),
                ));
            }
        }
        pairs.sort_by(|x, y| y.0.cmp(&x.0).then(y.1.cmp(&x.1)));
        pairs.truncate(PAIRS);

        let recent: Value = sqlx::query_scalar(&format!(
            "SELECT coalesce(jsonb_agg(to_jsonb(r) - 'sort' ORDER BY r.sort DESC), '[]') FROM (
                 SELECT * FROM (
                     SELECT h.id, 'live' AS kind, h.created_at AS sort, to_char(h.created_at AT TIME ZONE 'UTC', {ISO}) AS \"createdAt\", h.reason,
                            CASE WHEN h.room_code IS NOT NULL THEN 'confirmed' WHEN h.closed OR h.ready_by <= now() THEN 'cancelled' ELSE 'open' END AS status,
                            (SELECT jsonb_agg(jsonb_build_object('name', u.name, 'response',
                                 CASE WHEN s.ready THEN 'accepted' WHEN h.passed_by = s.who THEN 'declined' ELSE 'pending' END))
                             FROM (VALUES (h.a_id, h.a_ready), (h.b_id, h.b_ready)) AS s(who, ready) JOIN public.\"user\" u ON u.id = s.who) AS people
                     FROM core.gather_match h
                     UNION ALL
                     SELECT g.id, 'round', g.created_at, to_char(g.created_at AT TIME ZONE 'UTC', {ISO}), g.reason, g.status,
                            (SELECT jsonb_agg(jsonb_build_object('name', u.name, 'response', p.response))
                             FROM core.gather_member p JOIN public.\"user\" u ON u.id = p.account_id WHERE p.meeting_id = g.id)
                     FROM core.gather_meeting g) AS every
                 ORDER BY sort DESC LIMIT 20) AS r"
        ))
        .fetch_one(&self.db)
        .await?;

        let stats: Value = sqlx::query_scalar(&format!(
            "{WINDOW}
             SELECT jsonb_build_object(
                'days', 14, 'live', {live}, 'round', {round},
                'perDay', (SELECT jsonb_agg(jsonb_build_object('day', to_char(d.day, 'YYYY-MM-DD'),
                        'matches', (SELECT count(*) FROM m WHERE (m.created_at AT TIME ZONE 'UTC')::date = d.day::date),
                        'confirmed', (SELECT count(*) FROM m WHERE (m.created_at AT TIME ZONE 'UTC')::date = d.day::date AND m.status = 'confirmed'))
                        ORDER BY d.day)
                    FROM generate_series((now() AT TIME ZONE 'UTC')::date - 13, (now() AT TIME ZONE 'UTC')::date, interval '1 day') AS d(day)),
                'byHour', (SELECT jsonb_agg((SELECT count(*) FROM m WHERE extract(hour FROM m.created_at AT TIME ZONE 'UTC') = h.hour) ORDER BY h.hour)
                    FROM generate_series(0, 23) AS h(hour)),
                'people', (SELECT jsonb_build_object('profiles', count(*), 'optedIn', count(*) FILTER (WHERE opted_in),
                        'withTags', count(*) FILTER (WHERE cardinality(offers) + cardinality(needs) + cardinality(topics) > 0))
                    FROM core.gather_profile))",
            live = tally("live"),
            round = tally("round"),
        ))
        .fetch_one(&self.db)
        .await?;

        let pool: Vec<Value> = queue
            .iter()
            .map(|row| {
                json!({
                    "name": row.get::<String, _>("name"),
                    "topic": row.get::<String, _>("topic"),
                    "status": if row.get::<bool, _>("matched") { "matched" } else { "waiting" },
                    "joinedAt": row.get::<String, _>("joined_at"),
                    "languages": row.get::<Vec<String>, _>("languages"),
                })
            })
            .collect();
        Ok(json!({"pool": pool, "pairs": pairs.into_iter().map(|(_, _, pair)| pair).collect::<Vec<_>>(), "recent": recent, "stats": stats}))
    }
}
