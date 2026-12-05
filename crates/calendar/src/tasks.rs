//! A person's own tasks, and planning them into a day.
use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Calendar, DAY, ISO, MAX_TASK_TITLE, OPEN_TASKS, gone, notes, one_at_a_time, plan, refused, title};

const MIN_MINUTES: i32 = 5;
const MAX_MINUTES: i32 = 480;
const DEFAULT_MINUTES: i32 = 30;
const BATCH: usize = 30;
const DONE: i64 = 200;
const ARCHIVED: i64 = 50;
const SOMEDAY: usize = 20;

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Todo,
    Done,
    Archived,
}

impl Status {
    fn name(self) -> &'static str {
        match self {
            Status::Todo => "todo",
            Status::Done => "done",
            Status::Archived => "archived",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewTask {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub due_on: Option<String>,
    pub scheduled_at: Option<String>,
    pub minutes: Option<i32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChange {
    pub task_id: Uuid,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub status: Option<Status>,
    /// An empty string takes the day off.
    pub due_on: Option<String>,
    /// An empty string takes it off the calendar.
    pub scheduled_at: Option<String>,
    pub minutes: Option<i32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Place {
    pub task_id: Uuid,
    pub starts_at: String,
    pub minutes: Option<i32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    pub day: String,
    /// An IANA name such as `Asia/Yangon`.
    pub timezone: String,
    pub from: Option<String>,
    pub until: Option<String>,
    pub task_ids: Option<Vec<Uuid>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: Uuid,
    pub title: String,
    pub notes: String,
    pub status: String,
    pub due_on: Option<String>,
    pub scheduled_at: Option<String>,
    pub ends_at: Option<String>,
    pub minutes: i32,
    pub done_at: Option<String>,
    #[serde(skip)]
    pub start: Option<i64>,
}

// $1 the owner, $2 the date format.
const TASK: &str = "SELECT id, title, notes, status, minutes, to_char(due_on, 'YYYY-MM-DD') AS due_on,
       to_char(scheduled_at AT TIME ZONE 'UTC', $2) AS scheduled_at,
       to_char((scheduled_at + make_interval(mins => minutes)) AT TIME ZONE 'UTC', $2) AS ends_at,
       to_char(done_at AT TIME ZONE 'UTC', $2) AS done_at,
       extract(epoch FROM scheduled_at)::bigint AS start
     FROM core.task WHERE owner_id = $1";

fn task(row: &PgRow) -> Task {
    Task {
        id: row.get("id"),
        title: row.get("title"),
        notes: row.get("notes"),
        status: row.get("status"),
        due_on: row.get("due_on"),
        scheduled_at: row.get("scheduled_at"),
        ends_at: row.get("ends_at"),
        minutes: row.get("minutes"),
        done_at: row.get("done_at"),
        start: row.get("start"),
    }
}

fn length(minutes: i32) -> Result<i32> {
    if !(MIN_MINUTES..=MAX_MINUTES).contains(&minutes) {
        return Err(bad("A task takes 5 minutes to 8 hours"));
    }
    Ok(minutes)
}

fn full() -> Error {
    refused("You can have up to 500 open tasks. Finish or archive some first")
}

/// `HH:MM`.
fn is_clock(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 5 && bytes[2] == b':' && [0, 1, 3, 4].iter().all(|at| bytes[*at].is_ascii_digit()) && &text[..2] < "24" && &text[3..] < "60"
}

impl Calendar {
    async fn open_tasks(&self, account: Uuid) -> Result<Vec<Task>> {
        let sql = format!("{TASK} AND status = 'todo' ORDER BY created_at, id LIMIT {OPEN_TASKS}");
        let rows = sqlx::query(&sql).bind(account).bind(ISO).fetch_all(&self.db).await?;
        Ok(rows.iter().map(task).collect())
    }

    /// Every open task, and those finished or planned between two moments. `archived` gives the archive instead.
    pub async fn tasks(&self, account: Uuid, from: Option<&str>, to: Option<&str>, archived: bool) -> Result<Vec<Task>> {
        if archived {
            let sql = format!("{TASK} AND status = 'archived' ORDER BY updated_at DESC LIMIT {ARCHIVED}");
            let rows = sqlx::query(&sql).bind(account).bind(ISO).fetch_all(&self.db).await?;
            return Ok(rows.iter().map(task).collect());
        }
        let from = match from {
            Some(text) => self.moment(text).await?,
            None => self.now().await? - 7 * DAY,
        };
        let to = match to {
            Some(text) => self.moment(text).await?,
            None => self.now().await? + 14 * DAY,
        };
        let mut tasks = self.open_tasks(account).await?;
        let done = format!(
            "{TASK} AND status = 'done' AND ((done_at >= to_timestamp($3) AND done_at < to_timestamp($4))
                OR (scheduled_at >= to_timestamp($3) AND scheduled_at < to_timestamp($4)))
             ORDER BY done_at DESC LIMIT {DONE}"
        );
        let rows = sqlx::query(&done).bind(account).bind(ISO).bind(from).bind(to).fetch_all(&self.db).await?;
        tasks.extend(rows.iter().map(task));
        Ok(tasks)
    }

    /// Adds a task, once per `once`.
    pub async fn add(&self, account: Uuid, new: NewTask, once: &str) -> Result<Uuid> {
        let (name, about) = (title(&new.title, MAX_TASK_TITLE)?.to_owned(), notes(&new.notes)?.to_owned());
        let minutes = length(new.minutes.unwrap_or(DEFAULT_MINUTES))?;
        let due = new.due_on.filter(|day| !day.is_empty());
        if let Some(day) = &due {
            self.day(day).await?;
        }
        let start = match new.scheduled_at.as_deref().filter(|text| !text.is_empty()) {
            Some(text) => Some(self.moment(text).await?),
            None => None,
        };
        let mut tx = self.db.begin().await?;
        one_at_a_time(&mut tx, account).await?;
        let made: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.task WHERE owner_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = made {
            return Ok(id);
        }
        let open: i64 = sqlx::query_scalar("SELECT count(*) FROM core.task WHERE owner_id = $1 AND status = 'todo'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if open >= OPEN_TASKS {
            return Err(full());
        }
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO core.task (id, owner_id, title, notes, due_on, scheduled_at, minutes, once)
             VALUES ($1, $2, $3, $4, $5::date, to_timestamp($6::bigint), $7, $8)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(about)
        .bind(due)
        .bind(start)
        .bind(minutes)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.tell([account]);
        Ok(id)
    }

    /// Changes what is given. Done and archived tasks are kept and can be opened again.
    pub async fn update(&self, account: Uuid, change: TaskChange) -> Result<()> {
        let name = change.title.as_deref().map(|text| title(text, MAX_TASK_TITLE)).transpose()?;
        let about = change.notes.as_deref().map(notes).transpose()?;
        let minutes = change.minutes.map(length).transpose()?;
        let due = change.due_on.as_deref().filter(|day| !day.is_empty());
        if let Some(day) = due {
            self.day(day).await?;
        }
        let start = match change.scheduled_at.as_deref().filter(|text| !text.is_empty()) {
            Some(text) => Some(self.moment(text).await?),
            None => None,
        };
        let mut tx = self.db.begin().await?;
        one_at_a_time(&mut tx, account).await?;
        let status: String = sqlx::query_scalar("SELECT status FROM core.task WHERE id = $1 AND owner_id = $2 FOR UPDATE")
            .bind(change.task_id)
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| gone("Task"))?;
        if change.status == Some(Status::Todo) && status != "todo" {
            let open: i64 = sqlx::query_scalar("SELECT count(*) FROM core.task WHERE owner_id = $1 AND status = 'todo'")
                .bind(account)
                .fetch_one(&mut *tx)
                .await?;
            if open >= OPEN_TASKS {
                return Err(full());
            }
        }
        sqlx::query(
            "UPDATE core.task SET title = coalesce($2, title), notes = coalesce($3, notes), minutes = coalesce($4, minutes),
                    due_on = CASE WHEN $5 THEN $6::date ELSE due_on END,
                    scheduled_at = CASE WHEN $7 THEN to_timestamp($8::bigint) ELSE scheduled_at END,
                    status = coalesce($9, status),
                    done_at = CASE WHEN coalesce($9, status) = 'done' THEN coalesce(done_at, now()) END,
                    updated_at = now()
             WHERE id = $1",
        )
        .bind(change.task_id)
        .bind(name)
        .bind(about)
        .bind(minutes)
        .bind(change.due_on.is_some())
        .bind(due)
        .bind(change.scheduled_at.is_some())
        .bind(start)
        .bind(change.status.map(Status::name))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.tell([account]);
        Ok(())
    }

    /// Puts open tasks at times. All of them, or none.
    pub async fn schedule(&self, account: Uuid, blocks: Vec<Place>) -> Result<usize> {
        if blocks.is_empty() || blocks.len() > BATCH {
            return Err(bad("Plan 1 to 30 tasks at a time"));
        }
        let mut seen = HashSet::new();
        if !blocks.iter().all(|block| seen.insert(block.task_id)) {
            return Err(bad("Each task can be planned once"));
        }
        let mut placed = Vec::new();
        for block in &blocks {
            let minutes = block.minutes.map(length).transpose()?;
            placed.push((block.task_id, self.moment(&block.starts_at).await?, minutes));
        }
        // In one order, so two plans of the same tasks cannot wait on each other.
        placed.sort_by_key(|(id, _, _)| *id);
        let mut tx = self.db.begin().await?;
        for (id, start, minutes) in &placed {
            let done = sqlx::query(
                "UPDATE core.task SET scheduled_at = to_timestamp($3::bigint), minutes = coalesce($4, minutes), updated_at = now()
                 WHERE id = $1 AND owner_id = $2 AND status = 'todo'",
            )
            .bind(id)
            .bind(account)
            .bind(start)
            .bind(minutes)
            .execute(&mut *tx)
            .await?;
            if done.rows_affected() == 0 {
                return Err(Error(StatusCode::NOT_FOUND, "Some of those tasks are done, archived or not yours".into()));
            }
        }
        tx.commit().await?;
        self.tell([account]);
        Ok(placed.len())
    }

    /// A proposal for one day: which tasks fit where. Nothing is saved; `schedule` saves what the person agreed to.
    pub async fn plan(&self, account: Uuid, ask: Plan) -> Result<Value> {
        self.day(&ask.day).await?;
        let (from, until) = (ask.from.as_deref().unwrap_or("09:00"), ask.until.as_deref().unwrap_or("18:00"));
        if !is_clock(from) || !is_clock(until) || from >= until {
            return Err(bad("The day runs from one HH:MM to a later one"));
        }
        let known: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = $1)")
            .bind(&ask.timezone)
            .fetch_one(&self.db)
            .await?;
        if !known {
            return Err(bad("Give a time zone such as Asia/Yangon"));
        }
        let bounds = sqlx::query(
            "SELECT extract(epoch FROM ($1::date + $2::time) AT TIME ZONE $4)::bigint AS opens,
                    extract(epoch FROM ($1::date + $3::time) AT TIME ZONE $4)::bigint AS closes,
                    extract(epoch FROM $1::date::timestamp AT TIME ZONE $4)::bigint AS day_start,
                    extract(epoch FROM ($1::date + 1)::timestamp AT TIME ZONE $4)::bigint AS day_end",
        )
        .bind(&ask.day)
        .bind(from)
        .bind(until)
        .bind(&ask.timezone)
        .fetch_one(&self.db)
        .await?;
        let (day_start, day_end): (i64, i64) = (bounds.get("day_start"), bounds.get("day_end"));
        let open = self.open_tasks(account).await?;
        // Those asked for, else those due by this day and not yet planned.
        let mut chosen: Vec<&Task> = open
            .iter()
            .filter(|task| match &ask.task_ids {
                Some(ids) => ids.contains(&task.id),
                None => task.start.is_none() && task.due_on.as_deref().is_some_and(|due| due <= ask.day.as_str()),
            })
            .collect();
        // Most urgent first; those without a day keep their order at the end.
        chosen.sort_by_key(|task| task.due_on.clone().unwrap_or_else(|| "9999".into()));
        chosen.truncate(BATCH);
        let planning: HashSet<Uuid> = chosen.iter().map(|task| task.id).collect();

        let mut busy: Vec<(i64, i64, String)> = self
            .items(account, day_start, day_end)
            .await?
            .into_iter()
            .filter(|item| item.status != "cancelled" && item.response.as_deref() != Some("declined"))
            .map(|item| (item.start, item.end, item.title))
            .collect();
        busy.extend(open.iter().filter(|task| !planning.contains(&task.id)).filter_map(|task| {
            let start = task.start?;
            let end = start + i64::from(task.minutes) * 60;
            (start < day_end && end > day_start).then(|| (start, end, task.title.clone()))
        }));
        busy.sort();

        let lengths: Vec<i64> = chosen.iter().map(|task| i64::from(task.minutes)).collect();
        let taken: Vec<(i64, i64)> = busy.iter().map(|(start, end, _)| (*start, *end)).collect();
        let (blocks, left) = plan::fit(&lengths, &taken, bounds.get("opens"), bounds.get("closes"), self.now().await?);

        // The database writes the times, two to a block and two to each busy thing, in this order.
        let moments: Vec<i64> = blocks
            .iter()
            .flat_map(|block| [block.start, block.end])
            .chain(busy.iter().flat_map(|(start, end, _)| [*start, *end]))
            .collect();
        let written: Vec<String> =
            sqlx::query_scalar("SELECT to_char(to_timestamp(m) AT TIME ZONE 'UTC', $2) FROM unnest($1::bigint[]) WITH ORDINALITY AS t(m, n) ORDER BY n")
                .bind(&moments)
                .bind(ISO)
                .fetch_all(&self.db)
                .await?;
        let mut written = written.as_chunks::<2>().0.iter();
        let proposal: Vec<Value> = blocks
            .iter()
            .zip(written.by_ref())
            .map(|(block, times)| {
                let task = chosen[block.task];
                json!({"taskId": task.id, "title": task.title, "minutes": task.minutes, "startsAt": times[0], "endsAt": times[1]})
            })
            .collect();
        let busy: Vec<Value> = busy
            .iter()
            .zip(written)
            .map(|((_, _, title), times)| json!({"title": title, "startsAt": times[0], "endsAt": times[1]}))
            .collect();
        let named = |task: &Task| json!({"taskId": task.id, "title": task.title, "minutes": task.minutes});
        let someday: Vec<Value> = open
            .iter()
            .filter(|task| task.due_on.is_none() && task.start.is_none() && !planning.contains(&task.id))
            .take(SOMEDAY)
            .map(named)
            .collect();
        Ok(json!({
            "saved": false,
            "day": ask.day,
            "timezone": ask.timezone,
            "busy": busy,
            "proposal": proposal,
            "notPlaced": left.iter().map(|at| named(chosen[*at])).collect::<Vec<_>>(),
            "someday": someday,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_clock_time_is_two_digits_each() {
        assert!(is_clock("00:00") && is_clock("23:59"));
        for wrong in ["24:00", "09:60", "9:00", "09-00", "noon", "+9:00"] {
            assert!(!is_clock(wrong), "{wrong}");
        }
    }
}
