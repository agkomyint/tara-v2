//! Running the `tarafold` program: one process a run, in a folder of its own, with no network of ours handed to it,
//! few threads, low priority and a time limit. The CSV is written to that folder and nothing outlives the run.
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::Value;
use tokio::process::Command;

/// What one run needs.
pub struct Job {
    pub csv: String,
    /// Arguments after `run input.csv`, each already checked.
    pub args: Vec<String>,
    pub seconds: u64,
}

pub struct Done {
    pub report: Value,
    pub html: String,
}

pub enum Failure {
    /// Ours: the program is missing or could not start, so nothing is charged.
    Ours(String),
    /// Theirs: the data or settings could not be used. What it said is kept.
    Theirs(String),
    /// It did not finish in time.
    Late,
}

pub type Runner = Arc<dyn Fn(Job) -> BoxFuture<'static, Result<Done, Failure>> + Send + Sync>;

/// Runs the program at `binary`.
pub fn program(binary: PathBuf) -> Runner {
    Arc::new(move |job| {
        let binary = binary.clone();
        Box::pin(async move { go(&binary, job).await })
    })
}

async fn go(binary: &PathBuf, job: Job) -> Result<Done, Failure> {
    let folder = std::env::temp_dir().join(format!("tarafold-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(|error| Failure::Ours(error.to_string()))?;
    let result = inside(binary, &folder, job).await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    result
}

async fn inside(binary: &PathBuf, folder: &PathBuf, job: Job) -> Result<Done, Failure> {
    tokio::fs::write(folder.join("input.csv"), &job.csv)
        .await
        .map_err(|error| Failure::Ours(error.to_string()))?;
    let mut command = if cfg!(unix) {
        let mut command = Command::new("nice");
        command.args(["-n", "10"]).arg(binary);
        command
    } else {
        Command::new(binary)
    };
    command
        .current_dir(folder)
        .env_clear()
        .env("RAYON_NUM_THREADS", "2")
        .args(["--threads=2", "run", "input.csv", "--out=out", "--format=json"])
        .args(&job.args)
        .arg(format!("--time-budget={}s", job.seconds.saturating_sub(10).max(5)))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    let child = command.spawn().map_err(|error| Failure::Ours(format!("could not start tarafold: {error}")))?;
    let finished = tokio::time::timeout(Duration::from_secs(job.seconds), child.wait_with_output()).await;
    let output = match finished {
        Err(_) => return Err(Failure::Late),
        Ok(Err(error)) => return Err(Failure::Ours(error.to_string())),
        Ok(Ok(output)) => output,
    };
    if !output.status.success() {
        // Its own message about the data or settings; cut, and never the data itself.
        let said = String::from_utf8_lossy(&output.stderr);
        let said: String = said
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("it could not use that data")
            .chars()
            .take(300)
            .collect();
        return Err(Failure::Theirs(said));
    }
    let report = tokio::fs::read(folder.join("out/report.json"))
        .await
        .map_err(|error| Failure::Ours(format!("no report: {error}")))?;
    let report: Value = serde_json::from_slice(&report).map_err(|error| Failure::Ours(format!("bad report: {error}")))?;
    let html = tokio::fs::read_to_string(folder.join("out/report.html")).await.unwrap_or_default();
    Ok(Done { report, html })
}
