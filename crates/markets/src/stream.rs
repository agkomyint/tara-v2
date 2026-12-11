//! Live prices. One feed for everybody, fanned out to screens at `GET /v1/markets/stream`.
//!
//! - **The floor** is polling: every 10 seconds the coins somebody is watching are read together, so the stream works
//!   with any key, or none.
//! - **On top**, with Taraspace's Pro key, one WebSocket to CoinGecko's stream (`CGSimplePrice`) pushes a price as it
//!   changes. It connects only while someone watches, and a lost connection is retried with a growing wait.
//! - A screen asks for coins and gets a `snapshot` of them, then `tick`s. The key stays here and is never logged.
use std::{
    collections::{HashMap, HashSet},
    convert::Infallible,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Router,
    extract::{Query, State},
    http::HeaderMap,
    response::sse::{Event, KeepAlive, Sse},
    routing::get,
};
use futures_util::{SinkExt, Stream, StreamExt, stream};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_auth::Auth;
use tara_db::{Result, bad};
use tokio::sync::broadcast;
use tokio_tungstenite::{connect_async, tungstenite::Message};

use crate::Markets;

/// Most coins one feed reads at once, so a flood of screens cannot spend the key.
const MOST_WATCHED: usize = 100;
const POLL: Duration = Duration::from_secs(10);
const CHANNEL: &str = r#"{"channel":"CGSimplePrice"}"#;

pub(crate) struct Hub {
    tx: broadcast::Sender<Value>,
    /// Coin id to how many screens watch it.
    wanted: Mutex<HashMap<String, usize>>,
    key: Option<String>,
    upstream: AtomicBool,
}

impl Hub {
    pub(crate) fn new(key: Option<String>) -> Self {
        Self {
            tx: broadcast::channel(512).0,
            wanted: Mutex::default(),
            key,
            upstream: AtomicBool::new(false),
        }
    }

    /// Whether prices are being pushed by CoinGecko now, and not only polled.
    pub(crate) fn upstream(&self) -> bool {
        self.upstream.load(Ordering::Relaxed)
    }

    fn ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.wanted.lock().map(|wanted| wanted.keys().cloned().collect()).unwrap_or_default();
        ids.sort();
        ids.truncate(MOST_WATCHED);
        ids
    }

    fn watch(&self, ids: &[String]) {
        if let Ok(mut wanted) = self.wanted.lock() {
            for id in ids {
                *wanted.entry(id.clone()).or_insert(0) += 1;
            }
        }
    }

    fn unwatch(&self, ids: &[String]) {
        if let Ok(mut wanted) = self.wanted.lock() {
            for id in ids {
                if let Some(count) = wanted.get_mut(id) {
                    *count -= 1;
                    if *count == 0 {
                        wanted.remove(id);
                    }
                }
            }
        }
    }

    fn send(&self, tick: Value) {
        // Nobody listening is not a problem.
        let _ = self.tx.send(tick);
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_millis() as u64)
}

pub(crate) fn start(markets: Markets) {
    let polling = markets.clone();
    tokio::spawn(async move {
        let mut every = tokio::time::interval(POLL);
        loop {
            every.tick().await;
            let ids = polling.inner.hub.ids();
            if ids.is_empty() {
                continue;
            }
            match polling.rows(None, &ids, "usd", None).await {
                Ok(rows) => {
                    for coin in rows {
                        polling.inner.hub.send(json!({
                            "id": coin["id"], "price": coin["price"], "change24h": coin["change24h"],
                            "marketCap": coin["marketCap"], "volume24h": coin["volume24h"], "at": now_ms(),
                        }));
                    }
                }
                Err(error) => tracing::warn!(error = %error.1, "the markets poll failed"),
            }
        }
    });
    if markets.inner.hub.key.is_some() {
        tokio::spawn(upstream(markets));
    }
}

/// Keeps one connection to CoinGecko's stream open while anyone watches.
async fn upstream(markets: Markets) {
    let hub = &markets.inner.hub;
    let mut wait = 2;
    loop {
        if hub.ids().is_empty() {
            tokio::time::sleep(Duration::from_secs(5)).await;
            continue;
        }
        match session(&markets).await {
            Ok(()) => wait = 2,
            Err(error) => tracing::warn!(%error, "the CoinGecko stream ended"),
        }
        hub.upstream.store(false, Ordering::Relaxed);
        tokio::time::sleep(Duration::from_secs(wait)).await;
        wait = (wait * 2).min(120);
    }
}

async fn session(markets: &Markets) -> std::result::Result<(), String> {
    let hub = &markets.inner.hub;
    let key = hub.key.as_deref().ok_or("no key")?;
    let (mut socket, _) = connect_async(format!("wss://stream.coingecko.com/v1?x_cg_pro_api_key={key}"))
        .await
        .map_err(|error| format!("could not connect: {}", error.to_string().replace(key, "…")))?;
    socket
        .send(Message::text(json!({"command": "subscribe", "identifier": CHANNEL}).to_string()))
        .await
        .map_err(|error| error.to_string())?;
    hub.upstream.store(true, Ordering::Relaxed);
    let mut sent: Vec<String> = Vec::new();
    let mut idle = 0;
    let mut check = tokio::time::interval(Duration::from_secs(5));
    loop {
        tokio::select! {
            _ = check.tick() => {
                let ids = hub.ids();
                idle = if ids.is_empty() { idle + 1 } else { 0 };
                // Nobody has watched for a minute: let go of the connection.
                if idle >= 12 {
                    return Ok(());
                }
                if !ids.is_empty() && ids != sent {
                    let data = json!({"coin_id": ids, "action": "set_tokens"}).to_string();
                    socket.send(Message::text(json!({"command": "message", "identifier": CHANNEL, "data": data}).to_string())).await.map_err(|error| error.to_string())?;
                    sent = ids;
                }
            }
            next = socket.next() => match next {
                Some(Ok(Message::Text(text))) => {
                    if let Ok(message) = serde_json::from_str::<Value>(&text)
                        && let Some(tick) = tick_of(&message)
                    {
                        hub.send(tick);
                    }
                }
                Some(Ok(Message::Close(_))) | None => return Ok(()),
                Some(Ok(_)) => {}
                Some(Err(error)) => return Err(error.to_string()),
            },
        }
    }
}

/// A price pushed by CoinGecko: `c` the channel, `i` the coin, `p` the price in USD, `pp` the 24 hour change in
/// percent, `m` the market cap, `v` the 24 hour volume and `t` the time in seconds.
fn tick_of(message: &Value) -> Option<Value> {
    if message["c"] != "C1" {
        return None;
    }
    let price = message["p"].as_f64()?;
    Some(json!({
        "id": message["i"].as_str()?, "price": price, "change24h": message["pp"],
        "marketCap": message["m"], "volume24h": message["v"],
        "change7d": message["pp7d"], "change30d": message["pp30d"], "change1y": message["pp1y"],
        "circulatingSupply": message["cs"], "fdv": message["fdv"],
        "at": message["t"].as_u64().map_or_else(now_ms, |seconds| seconds * 1000),
    }))
}

/// Takes a screen's coins off the feed when its stream is dropped.
struct Watching {
    markets: Markets,
    ids: Vec<String>,
}

impl Watching {
    fn new(markets: Markets, ids: Vec<String>) -> Self {
        markets.inner.hub.watch(&ids);
        Self { markets, ids }
    }
}

impl Drop for Watching {
    fn drop(&mut self) {
        self.markets.inner.hub.unwatch(&self.ids);
    }
}

#[derive(Deserialize)]
struct Coins {
    #[serde(default)]
    coins: String,
}

#[derive(Clone)]
struct Shared {
    markets: Markets,
    auth: Auth,
}

pub fn router(markets: Markets, auth: Auth) -> Router {
    Router::new().route("/v1/markets/stream", get(live)).with_state(Shared { markets, auth })
}

async fn live(
    State(shared): State<Shared>,
    headers: HeaderMap,
    Query(query): Query<Coins>,
) -> Result<Sse<impl Stream<Item = std::result::Result<Event, Infallible>>>> {
    let user = shared.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MARKETS)).await?;
    let terms: Vec<String> = query
        .coins
        .split(',')
        .map(|term| term.trim().to_owned())
        .filter(|term| !term.is_empty())
        .take(20)
        .collect();
    if terms.is_empty() {
        return Err(bad("Name at least one coin, like ?coins=bitcoin,ethereum"));
    }
    let markets = shared.markets;
    let ids = markets.resolve_all(user.id, &terms).await?;
    let first = markets.rows(Some(user.id), &ids, "usd", None).await?;
    let rx = markets.inner.hub.tx.subscribe();
    let state = Open {
        rx,
        ids: ids.iter().cloned().collect(),
        first: Some(first),
        _watching: Watching::new(markets, ids),
    };
    let events = stream::unfold(state, |mut open| async move {
        if let Some(rows) = open.first.take() {
            return Some((Ok(event("snapshot", &json!({"coins": rows}))), open));
        }
        loop {
            match open.rx.recv().await {
                Ok(tick) if tick["id"].as_str().is_some_and(|id| open.ids.contains(id)) => return Some((Ok(event("tick", &tick)), open)),
                Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    Ok(Sse::new(events).keep_alive(KeepAlive::default()))
}

struct Open {
    rx: broadcast::Receiver<Value>,
    ids: HashSet<String>,
    first: Option<Vec<Value>>,
    _watching: Watching,
}

fn event(name: &str, data: &Value) -> Event {
    Event::default().event(name).json_data(data).unwrap_or_else(|_| Event::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pushed_price_becomes_a_tick() {
        let tick = tick_of(&json!({"c": "C1", "i": "bitcoin", "p": 64000.5, "pp": -1.2, "m": 1.0, "v": 2.0, "t": 1_700_000_000})).unwrap();
        assert_eq!(tick["id"], "bitcoin");
        assert_eq!(tick["price"], json!(64000.5));
        assert_eq!(tick["at"], json!(1_700_000_000_000u64));
        assert!(tick_of(&json!({"type": "welcome"})).is_none());
        assert!(tick_of(&json!({"c": "C1", "i": "x"})).is_none());
    }

    #[test]
    fn coins_are_dropped_from_the_feed_with_the_last_screen() {
        let hub = Hub::new(None);
        let ids = vec!["bitcoin".to_owned()];
        hub.watch(&ids);
        hub.watch(&ids);
        hub.unwatch(&ids);
        assert_eq!(hub.ids(), ids);
        hub.unwatch(&ids);
        assert!(hub.ids().is_empty());
    }
}
