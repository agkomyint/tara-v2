//! Gather: video calls and meeting people. This crate owns `core.meet_room` and every `core.gather_*` table. Someone
//! waiting now is offered the best fit and both say yes; a daily round plans meetings for those who opted in; drop-ins
//! are open topics anyone may join; two who both say "meet again" are in each other's circle. Anyone signed in who has
//! a call's code may join it.
#![forbid(unsafe_code)]

pub mod matching;
mod meetings;
mod open;
mod profile;
mod queue;
pub mod rules;
mod staff;
mod tools;
mod video;

use sqlx::PgPool;
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

pub use meetings::Round;
pub use open::NewOpen;
pub use profile::{Profile, ProfileChange};
pub use queue::{Check, Partner, State};
pub use tools::Spec;
pub use video::{MAX_PEOPLE, Pass, Video};

/// Calls one person may start in a day.
pub const CALLS_PER_DAY: i64 = 30;

#[derive(Clone)]
pub struct Gather {
    db: PgPool,
    video: Option<Video>,
}

impl Gather {
    pub fn new(db: PgPool) -> Self {
        Self { db, video: None }
    }

    pub fn with_video(mut self, video: Option<Video>) -> Self {
        self.video = video;
        self
    }

    /// A new call's code. `once` names the request, so asking again with it gives the same call.
    pub async fn start(&self, account: Uuid, once: &str) -> Result<String> {
        let mut tx = self.db.begin().await?;
        // One person's requests run in turn, so the day's limit holds.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 20))")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let made: Option<String> = sqlx::query_scalar("SELECT code FROM core.meet_room WHERE created_by = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(code) = made {
            return Ok(code);
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.meet_room WHERE created_by = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= CALLS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough new calls for today".into()));
        }
        let code = new_room(&mut tx, account, once).await?;
        tx.commit().await?;
        Ok(code)
    }

    /// The pass that puts this person in a call that exists.
    pub async fn join(&self, account: Uuid, code: &str) -> Result<Pass> {
        let known = rules::is_room_code(code)
            && sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM core.meet_room WHERE code = $1)")
                .bind(code)
                .fetch_one(&self.db)
                .await?;
        if !known {
            return Err(Error(StatusCode::NOT_FOUND, "There is no such call".into()));
        }
        let video = self
            .video
            .as_ref()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Calls are not set up yet".into()))?;
        // The first name is all the others see.
        let name: Option<String> = sqlx::query_scalar("SELECT name FROM public.\"user\" WHERE id = $1")
            .bind(account)
            .fetch_optional(&self.db)
            .await?;
        video.pass(code, account, &first_name(name.as_deref())).await
    }
}

fn first_name(name: Option<&str>) -> String {
    name.and_then(|name| name.split_whitespace().next()).unwrap_or("Someone").to_string()
}

async fn new_room(tx: &mut sqlx::PgConnection, account: Uuid, once: &str) -> Result<String> {
    // Bytes 6 and 8 of a v4 UUID are partly fixed, so they are left out.
    let random = Uuid::new_v4().into_bytes();
    let code = rules::room_code(&std::array::from_fn(|index| random[[0, 1, 2, 3, 4, 5, 10, 11, 12][index]]));
    sqlx::query("INSERT INTO core.meet_room (code, created_by, once) VALUES ($1, $2, $3)")
        .bind(&code)
        .bind(account)
        .bind(once)
        .execute(tx)
        .await?;
    Ok(code)
}
