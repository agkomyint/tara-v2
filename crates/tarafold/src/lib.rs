//! Tarafold as a Tara app: a person's CSV (kept in `tara-files`, under their own account) goes in, equations, how far
//! to trust them and the next settings to try come out. The `tarafold` program does the work, one process a run
//! (`run.rs`), so a heavy run cannot take the core's own threads. Credit is held when a run is queued and settled on
//! the seconds it used; a run that failed on our side costs nothing. The data and the report are never logged.
#![forbid(unsafe_code)]

mod run;
mod tools;

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use tara_files::Files;
use tokio::sync::Semaphore;
use uuid::Uuid;

pub use run::{Done, Failure, Job, Runner, program};

/// The longest a run may take.
pub const MAX_SECONDS: u64 = 300;
/// Wallet units (1,000 = $1) a second of a run costs, and the least a run that did work costs.
pub const PER_SECOND: i64 = 1;
pub const MIN_CHARGE: i64 = 30;
/// Runs going at once on one core copy.
pub const AT_ONCE: usize = 2;
/// Queued or running runs one account may have, and runs it may make a day.
pub const OPEN_PER_ACCOUNT: i64 = 2;
pub const PER_DAY: i64 = 50;
/// The page of a report is kept up to this size.
const MAX_PAGE: usize = 8 * 1024 * 1024;
/// What Tara is shown of a report before it is cut.
const SHOWN: usize = 40_000;

#[derive(Clone)]
pub struct Tarafold {
    db: PgPool,
    files: Files,
    runner: Option<Runner>,
}

/// What to find out. Every column named must be in the CSV's first line.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub dataset: String,
    pub targets: Vec<String>,
    #[serde(default)]
    pub controls: Vec<String>,
    #[serde(default)]
    pub prefer: Vec<String>,
    #[serde(default)]
    pub require: Vec<String>,
    pub suggest: Option<u8>,
    #[serde(default)]
    pub ordered: bool,
}

fn text(value: &str, what: &str) -> Result<()> {
    if value.trim().is_empty() || value.len() > 120 || value.chars().any(char::is_control) {
        return Err(bad(&format!("{what} must be 1 to 120 characters of plain text")));
    }
    Ok(())
}

/// A dataset's name: short, no folders.
pub fn dataset_name(name: &str) -> Result<()> {
    let fine = !name.is_empty() && name.len() <= 60 && !name.starts_with('.') && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c));
    if fine {
        Ok(())
    } else {
        Err(bad("A dataset name is 1 to 60 letters, digits, - _ or ."))
    }
}

fn path(name: &str) -> String {
    format!("data/{name}.csv")
}

/// The columns in a CSV's first line.
fn columns(csv: &str) -> Vec<String> {
    csv.lines()
        .next()
        .unwrap_or("")
        .split(',')
        .map(|name| name.trim().trim_matches('"').to_string())
        .collect()
}

impl Settings {
    /// The arguments for the program, each as `--flag=value` so nothing a person wrote can be read as a flag.
    pub fn arguments(&self, header: &[String]) -> Result<Vec<String>> {
        if self.targets.is_empty() || self.targets.len() > 5 {
            return Err(bad("Name 1 to 5 target columns"));
        }
        if self.prefer.len() > 5 || self.require.len() > 5 || self.controls.len() > 20 {
            return Err(bad("At most 5 prefer, 5 require and 20 control columns"));
        }
        for column in self.targets.iter().chain(&self.controls) {
            text(column, "A column name")?;
            if column.contains(',') || !header.contains(column) {
                return Err(bad(&format!(
                    "\"{column}\" is not a column of the dataset (the first line is: {})",
                    header.join(", ")
                )));
            }
        }
        for goal in self.prefer.iter().chain(&self.require) {
            text(goal, "A goal")?;
        }
        let mut args = vec![format!("--target={}", self.targets.join(","))];
        if !self.controls.is_empty() {
            args.push(format!("--control={}", self.controls.join(",")));
        }
        args.extend(self.prefer.iter().map(|goal| format!("--prefer={goal}")));
        args.extend(self.require.iter().map(|goal| format!("--require={goal}")));
        if let Some(count) = self.suggest {
            args.push(format!("--suggest={}", count.clamp(1, 10)));
        }
        if self.ordered {
            args.push("--split=ordered".into());
        }
        Ok(args)
    }
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such analysis".into())
}

fn reserve() -> i64 {
    MAX_SECONDS as i64 * PER_SECOND
}

/// What `seconds` of running costs.
pub fn charge(seconds: i64) -> i64 {
    (seconds.max(0) * PER_SECOND).clamp(MIN_CHARGE, reserve())
}

impl Tarafold {
    pub fn new(db: PgPool, runner: Option<Runner>) -> Self {
        Self {
            files: Files::new(db.clone()),
            db,
            runner,
        }
    }

    /// False when there is no program to run, so nothing can be asked.
    pub fn available(&self) -> bool {
        self.runner.is_some()
    }

    /// Keeps a CSV as a dataset of the account's own, replacing one of the same name.
    pub async fn add_dataset(&self, account: Uuid, name: &str, csv: &str) -> Result<Value> {
        dataset_name(name)?;
        let header = columns(csv);
        if header.len() < 2 || csv.lines().count() < 3 {
            return Err(bad("A dataset is a CSV with a first line of column names and at least two rows"));
        }
        let entry = self.files.write(account, account, &path(name), csv).await?;
        Ok(json!({"name": name, "columns": header, "rows": csv.lines().count() - 1, "bytes": entry.bytes}))
    }

    pub async fn datasets(&self, account: Uuid) -> Result<Vec<Value>> {
        let all = self.files.list(account, account).await?;
        let mut found = Vec::new();
        for entry in all.iter().filter(|entry| entry.path.starts_with("data/") && entry.path.ends_with(".csv")) {
            let name = &entry.path["data/".len()..entry.path.len() - 4];
            let header = columns(&self.files.read(account, account, &entry.path).await?.content);
            found.push(json!({"name": name, "columns": header, "bytes": entry.bytes}));
        }
        Ok(found)
    }

    /// Queues a run and holds its most. `once` names the request, so asking again makes no second.
    pub async fn analyze(&self, account: Uuid, settings: Settings, once: &str) -> Result<Value> {
        if self.runner.is_none() {
            return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Analysis is off on this server".into()));
        }
        dataset_name(&settings.dataset)?;
        let csv = self.files.read(account, account, &path(&settings.dataset)).await?.content;
        settings.arguments(&columns(&csv))?;

        let (open, today): (i64, i64) = {
            let row = sqlx::query(
                "SELECT count(*) FILTER (WHERE status IN ('queued', 'running')) AS open,
                        count(*) FILTER (WHERE created_at > now() - interval '1 day') AS today
                 FROM core.analysis WHERE account_id = $1 AND once <> $2",
            )
            .bind(account)
            .bind(once)
            .fetch_one(&self.db)
            .await?;
            (row.get("open"), row.get("today"))
        };
        if open >= OPEN_PER_ACCOUNT {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                "Two analyses are already waiting or running; wait for one to finish".into(),
            ));
        }
        if today >= PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is the most analyses a day".into()));
        }

        let id = Uuid::new_v4();
        let made = sqlx::query(
            "INSERT INTO core.analysis (id, account_id, dataset, settings, status, once) VALUES ($1, $2, $3, $4, 'queued', $5)
             ON CONFLICT (account_id, once) DO NOTHING",
        )
        .bind(id)
        .bind(account)
        .bind(&settings.dataset)
        .bind(json!(settings))
        .bind(once)
        .execute(&self.db)
        .await?
        .rows_affected();
        if made == 0 {
            let existing: Uuid = sqlx::query_scalar("SELECT id FROM core.analysis WHERE account_id = $1 AND once = $2")
                .bind(account)
                .bind(once)
                .fetch_one(&self.db)
                .await?;
            return self.get(account, existing, false).await;
        }
        // The most it can cost is set aside first; a run is taken by a worker only once this is attached.
        let held = tara_wallet::hold_for(
            &self.db,
            account,
            &format!("analysis:{id}"),
            "analysis",
            reserve(),
            false,
            Some(MAX_SECONDS as i32 + 300),
        )
        .await;
        let operation = match held {
            Ok(operation) => operation,
            Err(error) => {
                sqlx::query("DELETE FROM core.analysis WHERE id = $1 AND operation_id IS NULL")
                    .bind(id)
                    .execute(&self.db)
                    .await?;
                return Err(error);
            }
        };
        sqlx::query("UPDATE core.analysis SET operation_id = $2 WHERE id = $1")
            .bind(id)
            .bind(operation)
            .execute(&self.db)
            .await?;
        self.get(account, id, false).await
    }

    /// One run of the account's. `page` adds the report's own page, which is large.
    pub async fn get(&self, account: Uuid, id: Uuid, page: bool) -> Result<Value> {
        let row = sqlx::query(
            "SELECT id, dataset, settings, status, seconds, charged, report, error,
                    CASE WHEN $3 THEN html END AS html,
                    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
             FROM core.analysis WHERE id = $1 AND account_id = $2",
        )
        .bind(id)
        .bind(account)
        .bind(page)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(missing)?;
        Ok(shown(&row))
    }

    pub async fn list(&self, account: Uuid) -> Result<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT id, dataset, settings, status, seconds, charged, NULL::jsonb AS report, error, NULL::text AS html,
                    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
             FROM core.analysis WHERE account_id = $1 ORDER BY created_at DESC LIMIT 50",
        )
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows.iter().map(shown).collect())
    }

    /// Takes queued runs for as long as the core lives, `AT_ONCE` together, on this copy. Any copy may.
    pub async fn work(self) {
        if self.runner.is_none() {
            return;
        }
        let slots = Arc::new(Semaphore::new(AT_ONCE));
        loop {
            let Ok(slot) = slots.clone().acquire_owned().await else { return };
            if let Err(error) = self.recover().await {
                tracing::warn!(error = %error.1, "analysis clean-up failed");
            }
            match self.claim().await {
                Ok(Some((id, account, settings, operation))) => {
                    let me = self.clone();
                    tokio::spawn(async move {
                        me.execute(id, account, settings, operation).await;
                        drop(slot);
                    });
                }
                Ok(None) => {
                    drop(slot);
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                Err(error) => {
                    tracing::warn!(error = %error.1, "analysis queue failed");
                    drop(slot);
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        }
    }

    async fn claim(&self) -> Result<Option<(Uuid, Uuid, Settings, Uuid)>> {
        let row = sqlx::query(
            "UPDATE core.analysis SET status = 'running', started_at = now()
             WHERE id = (SELECT id FROM core.analysis WHERE status = 'queued' AND operation_id IS NOT NULL
                         ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
             RETURNING id, account_id, settings, operation_id",
        )
        .fetch_optional(&self.db)
        .await?;
        let Some(row) = row else { return Ok(None) };
        let settings: Settings = serde_json::from_value(row.get("settings")).map_err(|error| Error(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))?;
        Ok(Some((row.get("id"), row.get("account_id"), settings, row.get("operation_id"))))
    }

    /// A run whose copy died: failed, and its hold given back.
    async fn recover(&self) -> Result<()> {
        let rows = sqlx::query(
            "UPDATE core.analysis SET status = 'failed', error = 'The server restarted while this ran; nothing was charged', finished_at = now()
             WHERE status = 'running' AND started_at < now() - make_interval(secs => $1) RETURNING operation_id",
        )
        .bind((MAX_SECONDS + 60) as f64)
        .fetch_all(&self.db)
        .await?;
        for row in rows {
            if let Some(operation) = row.get::<Option<Uuid>, _>("operation_id") {
                tara_wallet::refund(&self.db, operation).await?;
            }
        }
        Ok(())
    }

    async fn execute(&self, id: Uuid, account: Uuid, settings: Settings, operation: Uuid) {
        let started = Instant::now();
        let outcome = self.run_it(account, &settings).await;
        let seconds = started.elapsed().as_secs() as i64;
        let (status, error, report, html, charged) = match outcome {
            Ok(done) => {
                let html = (done.html.len() <= MAX_PAGE).then_some(done.html);
                ("done", None, Some(done.report), html, Some(charge(seconds)))
            }
            Err(Failure::Theirs(said)) => ("failed", Some(said), None, None, (seconds >= 2).then(|| charge(seconds))),
            Err(Failure::Late) => (
                "failed",
                Some(format!("It did not finish in {} seconds; try fewer columns or rows", MAX_SECONDS)),
                None,
                None,
                Some(reserve()),
            ),
            Err(Failure::Ours(said)) => {
                tracing::error!(analysis = %id, error = %said, "tarafold could not run");
                (
                    "failed",
                    Some("Tara could not run this; nothing was charged. Try again later".into()),
                    None,
                    None,
                    None,
                )
            }
        };
        // Money first: a settle that is repeated changes nothing, and a row left running is cleaned up.
        let paid = match charged {
            Some(amount) => tara_wallet::settle(&self.db, operation, amount).await,
            None => tara_wallet::refund(&self.db, operation).await.map(|()| 0),
        };
        if let Err(error) = &paid {
            tracing::error!(analysis = %id, error = %error.1, "analysis money not settled");
        }
        let saved = sqlx::query(
            "UPDATE core.analysis SET status = $2, error = $3, report = $4, html = $5, seconds = $6, charged = $7, finished_at = now()
             WHERE id = $1 AND status = 'running'",
        )
        .bind(id)
        .bind(status)
        .bind(error)
        .bind(report)
        .bind(html)
        .bind(seconds as i32)
        .bind(paid.as_ref().ok().copied().unwrap_or(0))
        .execute(&self.db)
        .await;
        if let Err(error) = saved {
            tracing::error!(analysis = %id, error = %error, "analysis result not saved");
        }
    }

    async fn run_it(&self, account: Uuid, settings: &Settings) -> std::result::Result<Done, Failure> {
        let runner = self.runner.clone().ok_or_else(|| Failure::Ours("no program".into()))?;
        let csv = self
            .files
            .read(account, account, &path(&settings.dataset))
            .await
            .map_err(|error| Failure::Theirs(error.1))?
            .content;
        let args = settings.arguments(&columns(&csv)).map_err(|error| Failure::Theirs(error.1))?;
        runner(Job {
            csv,
            args,
            seconds: MAX_SECONDS,
        })
        .await
    }
}

fn shown(row: &sqlx::postgres::PgRow) -> Value {
    let report: Option<Value> = row.get("report");
    let report = report.map(|report| {
        let bytes = report.to_string().len();
        if bytes <= SHOWN {
            report
        } else {
            let keys: Vec<&String> = report.as_object().map(|map| map.keys().collect()).unwrap_or_default();
            json!({"cut": true, "bytes": bytes, "keys": keys})
        }
    });
    json!({
        "id": row.get::<Uuid, _>("id"),
        "dataset": row.get::<String, _>("dataset"),
        "settings": row.get::<Value, _>("settings"),
        "status": row.get::<String, _>("status"),
        "seconds": row.get::<Option<i32>, _>("seconds"),
        "charged": row.get::<Option<i64>, _>("charged"),
        "report": report,
        "error": row.get::<Option<String>, _>("error"),
        "html": row.get::<Option<String>, _>("html"),
        "createdAt": row.get::<String, _>("created_at"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Settings {
        Settings {
            dataset: "lab".into(),
            targets: vec!["bacteria".into()],
            controls: vec!["water".into()],
            prefer: vec!["min:bacteria".into()],
            require: vec![],
            suggest: Some(50),
            ordered: true,
        }
    }

    #[test]
    fn arguments_are_flags_with_values_and_columns_must_exist() {
        let header: Vec<String> = ["day", "water", "bacteria"].map(String::from).to_vec();
        let args = settings().arguments(&header).unwrap();
        assert_eq!(
            args,
            [
                "--target=bacteria",
                "--control=water",
                "--prefer=min:bacteria",
                "--suggest=10",
                "--split=ordered"
            ]
        );
        let mut wrong = settings();
        wrong.targets = vec!["--out=/etc".into()];
        assert!(wrong.arguments(&header).is_err());
        let mut comma = settings();
        comma.controls = vec!["a,b".into()];
        assert!(comma.arguments(&header).is_err());
    }

    #[test]
    fn names_and_charges() {
        assert!(dataset_name("lab-2.csv").is_ok());
        for bad in ["", ".hidden", "a/b", "a b", &"x".repeat(61)] {
            assert!(dataset_name(bad).is_err(), "{bad}");
        }
        assert_eq!(charge(0), MIN_CHARGE);
        assert_eq!(charge(100), 100);
        assert_eq!(charge(10_000), reserve());
    }
}
