//! The reply as it is being written, in a Redis stream per turn. Losing it loses only the typing effect: the
//! saved messages in Postgres are the record. So a failed write is logged and nothing else stops.
use redis::{AsyncCommands, aio::ConnectionManager, streams::StreamRangeReply};
use serde_json::Value;
use uuid::Uuid;

/// A finished turn's pieces are kept this long for someone reconnecting.
const KEEP_SECONDS: i64 = 3600;
const MAX_EVENTS: usize = 20_000;

#[derive(Clone)]
pub struct Live {
    redis: ConnectionManager,
}

fn key(turn: Uuid) -> String {
    format!("tara:turn:{turn}")
}

impl Live {
    pub async fn connect(url: &str) -> Result<Self, String> {
        let client = redis::Client::open(url).map_err(|error| error.to_string())?;
        let redis = ConnectionManager::new(client).await.map_err(|error| error.to_string())?;
        Ok(Self { redis })
    }

    pub(crate) async fn push(&self, turn: Uuid, event: &Value) {
        let mut redis = self.redis.clone();
        let result: redis::RedisResult<()> = redis::pipe()
            .cmd("XADD")
            .arg(key(turn))
            .arg("MAXLEN")
            .arg("~")
            .arg(MAX_EVENTS)
            .arg("*")
            .arg("e")
            .arg(event.to_string())
            .ignore()
            .expire(key(turn), KEEP_SECONDS)
            .ignore()
            .query_async(&mut redis)
            .await;
        if let Err(error) = result {
            tracing::warn!(%error, %turn, "could not publish a reply piece");
        }
    }

    /// Events after the id `after` (`0` for the start), oldest first, as `(id, json)`.
    pub(crate) async fn read(&self, turn: Uuid, after: &str) -> redis::RedisResult<Vec<(String, String)>> {
        let mut redis = self.redis.clone();
        let reply: StreamRangeReply = redis.xrange_count(key(turn), format!("({after}"), "+", 500).await?;
        Ok(reply
            .ids
            .into_iter()
            .filter_map(|entry| {
                let event = entry.get::<String>("e")?;
                Some((entry.id, event))
            })
            .collect())
    }
}
