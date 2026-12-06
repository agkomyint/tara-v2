//! The leaderboard: who does the most, counted from what is already stored, and who asked to be named on it.
//! This crate owns `core.leaderboard_name`; everything counted is only read. To add a board, add it to `BOARDS`
//! and to the query.
#![forbid(unsafe_code)]

mod tools;

use serde::Serialize;
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_db::{Result, bad};
use uuid::Uuid;

pub use tools::Spec;

/// `overall` is made from the others: 1 for each message to Tara and 5 for each thing reviewed.
pub const BOARDS: [&str; 3] = ["overall", "tara", "reviews"];
/// Rolling windows, in days.
pub const PERIODS: [(&str, Option<i32>); 3] = [("week", Some(7)), ("month", Some(30)), ("all", None)];
const SIZE: i64 = 50;

#[derive(Clone)]
pub struct Leaderboard {
    db: PgPool,
}

/// One place. Name, handle and picture only for someone who asked to be shown and has no block with the reader.
#[derive(Debug, Serialize)]
pub struct Entry {
    pub rank: i64,
    pub value: i64,
    pub name: String,
    pub handle: Option<String>,
    pub image: Option<String>,
    pub me: bool,
}

#[derive(Debug, Serialize)]
pub struct Board {
    pub board: &'static str,
    pub period: &'static str,
    /// How many people are on it.
    pub total: i64,
    pub entries: Vec<Entry>,
    /// The reader's own place when it is below the ones listed.
    pub me: Option<Entry>,
    /// Whether the reader asked to be shown by name.
    pub shown: bool,
}

// $1 viewer, $2 board, $3 days (null is all time), $4 how many places.
// A review written without a name is not counted: a named count would give its writer away.
const RANKED: &str = "
WITH since AS (SELECT coalesce(now() - make_interval(days => $3), '-infinity'::timestamptz) AS at),
counted AS (
    SELECT t.account_id AS id, count(*) AS tara, 0::bigint AS reviews FROM core.turn t, since
    WHERE t.parent_id IS NULL AND t.status <> 'failed' AND t.created_at >= since.at GROUP BY t.account_id
    UNION ALL
    SELECT r.author_id, 0, count(DISTINCT r.item) FROM core.review r, since
    WHERE r.status = 'live' AND NOT r.anonymous AND r.created_at >= since.at GROUP BY r.author_id
),
scored AS (
    SELECT id, (CASE $2 WHEN 'tara' THEN sum(tara) WHEN 'reviews' THEN sum(reviews) ELSE sum(tara) + 5 * sum(reviews) END)::bigint AS value
    FROM counted GROUP BY id
),
ranked AS (
    SELECT s.id, s.value, rank() OVER (ORDER BY s.value DESC) AS rank,
        row_number() OVER (ORDER BY s.value DESC, s.id) AS place, count(*) OVER () AS total
    FROM scored s JOIN core.account a ON a.id = s.id AND a.active
    WHERE s.value > 0
)
SELECT r.rank, r.value, r.place, r.total, r.id = $1 AS me, u.name, u.image,
    CASE WHEN p.listed THEN p.handle END AS handle,
    coalesce(n.shown, false) AND NOT EXISTS (SELECT 1 FROM core.block b
        WHERE (b.blocker_id = $1 AND b.blocked_id = r.id) OR (b.blocker_id = r.id AND b.blocked_id = $1)) AS named
FROM ranked r
LEFT JOIN public.\"user\" u ON u.id = r.id
LEFT JOIN core.profile p ON p.account_id = r.id
LEFT JOIN core.leaderboard_name n ON n.account_id = r.id
WHERE r.place <= $4 OR r.id = $1
ORDER BY r.place";

fn entry(row: &PgRow) -> Entry {
    let named: bool = row.get("named");
    let name = named.then(|| row.get::<Option<String>, _>("name")).flatten();
    Entry {
        rank: row.get("rank"),
        value: row.get("value"),
        name: name
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "Member".into()),
        handle: if named { row.get("handle") } else { None },
        image: if named { row.get("image") } else { None },
        me: row.get("me"),
    }
}

impl Leaderboard {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    pub async fn read(&self, viewer: Uuid, board: &str, period: &str) -> Result<Board> {
        let board = *BOARDS.iter().find(|known| **known == board).ok_or_else(|| bad("There is no such board"))?;
        let (period, days) = *PERIODS
            .iter()
            .find(|(known, _)| *known == period)
            .ok_or_else(|| bad("The period is week, month or all"))?;
        let rows = sqlx::query(RANKED).bind(viewer).bind(board).bind(days).bind(SIZE).fetch_all(&self.db).await?;
        let total = rows.first().map_or(0, |row| row.get("total"));
        let (mut entries, mut me) = (Vec::new(), None);
        for row in &rows {
            if row.get::<i64, _>("place") <= SIZE {
                entries.push(entry(row));
            } else {
                me = Some(entry(row));
            }
        }
        let shown: Option<bool> = sqlx::query_scalar("SELECT shown FROM core.leaderboard_name WHERE account_id = $1")
            .bind(viewer)
            .fetch_optional(&self.db)
            .await?;
        Ok(Board {
            board,
            period,
            total,
            entries,
            me,
            shown: shown.unwrap_or(false),
        })
    }

    /// Whether the person is named on every board. Off until they turn it on.
    pub async fn show_name(&self, account: Uuid, shown: bool) -> Result<()> {
        sqlx::query(
            "INSERT INTO core.leaderboard_name (account_id, shown) VALUES ($1, $2)
             ON CONFLICT (account_id) DO UPDATE SET shown = $2, updated_at = now()",
        )
        .bind(account)
        .bind(shown)
        .execute(&self.db)
        .await?;
        Ok(())
    }
}
