//! Passive route health with a circuit breaker (from akmrouter). In memory; the database keeps the history.
use std::{
    collections::{HashMap, VecDeque},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

use crate::config::Route;

const WINDOW: usize = 40;
const TRIP_AFTER: u32 = 3;
const BASE_COOLDOWN: Duration = Duration::from_secs(30);
const MAX_COOLDOWN: Duration = Duration::from_secs(300);

#[derive(Default)]
struct Stat {
    ttfb: Option<f64>,
    consecutive: u32,
    trips: u32,
    open_until: Option<Instant>,
    window: VecDeque<bool>,
}

impl Stat {
    fn is_open(&self, now: Instant) -> bool {
        self.open_until.is_some_and(|until| until > now)
    }
    fn degraded(&self) -> bool {
        self.window.len() >= 5 && self.window.iter().filter(|ok| !**ok).count() * 5 >= self.window.len() * 2
    }
}

#[derive(Default)]
pub struct Health(Mutex<HashMap<(String, String), Stat>>);

impl Health {
    fn stats(&self) -> MutexGuard<'_, HashMap<(String, String), Stat>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Lower priority first; inside a tier healthy before degraded, then fastest first byte. Routes whose
    /// circuit is open go last, as a final resort.
    pub fn order<'a>(&self, mut routes: Vec<&'a Route>) -> Vec<&'a Route> {
        let now = Instant::now();
        let stats = self.stats();
        routes.sort_by_cached_key(|route| {
            let stat = stats.get(&(route.provider.clone(), route.upstream_model.clone()));
            (
                stat.is_some_and(|s| s.is_open(now)),
                route.priority,
                stat.is_some_and(Stat::degraded),
                stat.and_then(|s| s.ttfb).unwrap_or(0.0) as u64,
            )
        });
        routes
    }

    /// `healthy` is false for provider-side faults: timeouts, connection errors, 429, 5xx, bad credentials.
    pub fn record(&self, route: &Route, healthy: bool, ttfb_ms: i64) {
        let mut stats = self.stats();
        let stat = stats.entry((route.provider.clone(), route.upstream_model.clone())).or_default();
        stat.window.push_back(healthy);
        if stat.window.len() > WINDOW {
            stat.window.pop_front();
        }
        if healthy {
            stat.consecutive = 0;
            stat.trips = 0;
            stat.open_until = None;
            stat.ttfb = Some(stat.ttfb.map_or(ttfb_ms as f64, |old| old * 0.7 + ttfb_ms as f64 * 0.3));
        } else {
            stat.consecutive += 1;
            if stat.consecutive >= TRIP_AFTER {
                stat.trips += 1;
                let wait = BASE_COOLDOWN.saturating_mul(1 << (stat.trips - 1).min(4)).min(MAX_COOLDOWN);
                stat.open_until = Some(Instant::now() + wait);
            }
        }
    }
}
