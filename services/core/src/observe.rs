//! What admins can see. Never records arguments, results or keys.
//! These numbers are for this copy of the core since it started; stored history arrives with the database.

use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

const RECENT: usize = 100;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Ok,
    Failed,
    Unknown,
    Busy,
}

#[derive(Clone, Default, Serialize)]
pub struct ToolStats {
    pub calls: u64,
    pub failures: u64,
    pub total_ms: u64,
}

#[derive(Clone, Serialize)]
pub struct Event {
    pub at: u64,
    pub request_id: String,
    pub tool: String,
    pub outcome: Outcome,
    pub ms: u64,
}

#[derive(Default)]
struct Data {
    tools: BTreeMap<String, ToolStats>,
    recent: VecDeque<Event>,
    busy: u64,
    unauthorized: u64,
}

#[derive(Serialize)]
pub struct Snapshot {
    pub uptime_seconds: u64,
    pub unauthorized: u64,
    pub busy: u64,
    pub tools: BTreeMap<String, ToolStats>,
    /// Newest first.
    pub recent: Vec<Event>,
}

pub struct Observer {
    started: Instant,
    data: Mutex<Data>,
}

impl Default for Observer {
    fn default() -> Self {
        Self {
            started: Instant::now(),
            data: Mutex::default(),
        }
    }
}

impl Observer {
    fn data(&self) -> MutexGuard<'_, Data> {
        self.data.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn unauthorized(&self) {
        self.data().unauthorized += 1;
        tracing::warn!("refused a request without a valid key");
    }

    pub fn call(&self, request_id: &str, tool: &str, outcome: Outcome, took: Duration) {
        // Names callers invent are grouped, so they cannot grow the table without end.
        let tool = if matches!(outcome, Outcome::Unknown) { "(unknown)" } else { tool };
        let ms = u64::try_from(took.as_millis()).unwrap_or(u64::MAX);
        let outcome_name = serde_json::to_value(outcome)
            .ok()
            .and_then(|value| value.as_str().map(str::to_owned))
            .unwrap_or_default();
        tracing::info!(request_id, tool, outcome = %outcome_name, ms, "tool call");

        let mut data = self.data();
        match outcome {
            Outcome::Busy => data.busy += 1,
            Outcome::Ok | Outcome::Failed => {
                let stats = data.tools.entry(tool.to_owned()).or_default();
                stats.calls += 1;
                stats.failures += u64::from(matches!(outcome, Outcome::Failed));
                stats.total_ms = stats.total_ms.saturating_add(ms);
            }
            Outcome::Unknown => {}
        }
        let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs());
        data.recent.push_front(Event {
            at,
            request_id: request_id.to_owned(),
            tool: tool.to_owned(),
            outcome,
            ms,
        });
        data.recent.truncate(RECENT);
    }

    pub fn snapshot(&self) -> Snapshot {
        let data = self.data();
        Snapshot {
            uptime_seconds: self.started.elapsed().as_secs(),
            unauthorized: data.unauthorized,
            busy: data.busy,
            tools: data.tools.clone(),
            recent: data.recent.iter().cloned().collect(),
        }
    }
}
