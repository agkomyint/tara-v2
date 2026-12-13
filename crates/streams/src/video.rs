//! LiveKit: rooms, passes, and the recording (egress). Picture and sound never come through the core: the phone or
//! screen publishes to LiveKit, which writes the small MP4 straight to the files bucket.
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use jsonwebtoken::{EncodingKey, Header, encode};
use serde::Serialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};
use tara_spaces::R2;
use uuid::Uuid;

use crate::rules;

#[derive(Clone)]
pub struct Video {
    url: String,
    key: String,
    secret: String,
    http: reqwest::Client,
}

/// What one person needs to join one stream.
#[derive(Serialize)]
pub struct Pass {
    pub url: String,
    pub token: String,
}

/// How a recording stands at LiveKit.
pub struct Recorded {
    pub done: bool,
    pub failed: bool,
    pub size: i64,
    pub duration_ms: i64,
}

impl Video {
    /// `None`, and streaming is off, unless all three `LIVEKIT_*` values are set.
    pub fn read(http: reqwest::Client, var: impl Fn(&str) -> Option<String>) -> Option<Self> {
        Some(Self {
            url: var("LIVEKIT_URL")?,
            key: var("LIVEKIT_API_KEY")?,
            secret: var("LIVEKIT_API_SECRET")?,
            http,
        })
    }

    fn sign(&self, subject: &str, name: &str, seconds: u64, grant: Value) -> Result<String> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs());
        let claims = json!({"iss": self.key, "sub": subject, "name": name, "nbf": now - 10, "exp": now + seconds, "video": grant});
        encode(&Header::default(), &claims, &EncodingKey::from_secret(self.secret.as_bytes())).map_err(|error| {
            tracing::error!(%error, "cannot sign a stream pass");
            unavailable()
        })
    }

    fn address(&self) -> String {
        self.url.replacen("ws", "http", 1).trim_end_matches('/').to_string()
    }

    async fn call(&self, service: &str, method: &str, grant: Value, body: Value) -> Result<Value> {
        let admin = self.sign("tara-core", "Taraspace", 60, grant)?;
        let answer = self
            .http
            .post(format!("{}/twirp/livekit.{service}/{method}", self.address()))
            .bearer_auth(admin)
            .timeout(Duration::from_secs(10))
            .json(&body)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status);
        match answer {
            Ok(answer) => Ok(answer.json().await.unwrap_or_default()),
            Err(error) => {
                // The body holds a key for the bucket, so only the status is logged.
                tracing::error!(status = ?error.status(), method, "the video server refused a stream call");
                Err(unavailable())
            }
        }
    }

    pub(crate) async fn make_room(&self, id: Uuid) -> Result<()> {
        let body = json!({"name": rules::room(id), "max_participants": rules::MAX_VIEWERS + 1, "empty_timeout": rules::EMPTY_SECONDS});
        self.call("RoomService", "CreateRoom", json!({"roomCreate": true}), body).await.map(drop)
    }

    pub(crate) fn pass(&self, id: Uuid, identity: &str, name: &str, publish: bool) -> Result<Pass> {
        let grant = json!({"room": rules::room(id), "roomJoin": true, "canPublish": publish, "canSubscribe": true, "canPublishData": publish});
        Ok(Pass {
            url: self.url.clone(),
            token: self.sign(identity, name, rules::MAX_SECONDS, grant)?,
        })
    }

    /// Records the room to the bucket as one small MP4. Returns the recording's id.
    pub(crate) async fn start_recording(&self, id: Uuid, bucket: &R2) -> Result<String> {
        let body = json!({
            "room_name": rules::room(id),
            "layout": "speaker",
            "advanced": {
                "width": rules::WIDTH, "height": rules::HEIGHT, "depth": 24, "framerate": rules::FRAMERATE,
                "audio_codec": "AAC", "audio_bitrate": rules::AUDIO_KBPS, "audio_frequency": 44100,
                "video_codec": "H264_MAIN", "video_bitrate": rules::VIDEO_KBPS, "key_frame_interval": 4.0,
            },
            "file_outputs": [{
                "file_type": "MP4",
                "filepath": rules::file_key(id),
                "s3": {
                    "access_key": bucket.access_key, "secret": bucket.secret_key, "region": "auto", "force_path_style": true,
                    "endpoint": format!("https://{}.r2.cloudflarestorage.com", bucket.account_id), "bucket": bucket.bucket,
                },
            }],
        });
        let answer = self.call("Egress", "StartRoomCompositeEgress", json!({"roomRecord": true}), body).await?;
        pick(&answer, &["egress_id", "egressId"])
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(unavailable)
    }

    /// Stops the recording (it finishes the file) and closes the room, which sends everyone out.
    pub(crate) async fn stop(&self, id: Uuid, egress: Option<&str>) {
        if let Some(egress) = egress {
            let _ = self
                .call("Egress", "StopEgress", json!({"roomRecord": true}), json!({"egress_id": egress}))
                .await;
        }
        let _ = self
            .call("RoomService", "DeleteRoom", json!({"roomCreate": true}), json!({"room": rules::room(id)}))
            .await;
    }

    /// `None` when the server does not answer or does not know the recording.
    pub(crate) async fn recorded(&self, egress: &str) -> Option<Recorded> {
        let answer = self
            .call("Egress", "ListEgress", json!({"roomRecord": true}), json!({"egress_id": egress}))
            .await
            .ok()?;
        let item = pick(&answer, &["items"])?.as_array()?.first()?;
        // Status is a name or a number: 3 complete; 4 failed, 5 aborted, 6 limit reached.
        let status = item["status"]
            .as_str()
            .map(str::to_string)
            .or_else(|| item["status"].as_i64().map(|n| n.to_string()))?;
        let done = matches!(status.as_str(), "EGRESS_COMPLETE" | "3");
        let failed = matches!(status.as_str(), "EGRESS_FAILED" | "EGRESS_ABORTED" | "EGRESS_LIMIT_REACHED" | "4" | "5" | "6");
        let file = pick(item, &["file_results", "fileResults"])
            .and_then(Value::as_array)
            .and_then(|files| files.first());
        let number = |name: &str| {
            file.and_then(|file| file[name].as_i64().or_else(|| file[name].as_str()?.parse().ok()))
                .unwrap_or(0)
        };
        Some(Recorded {
            done,
            failed,
            size: number("size"),
            duration_ms: number("duration") / 1_000_000,
        })
    }
}

/// The first of these names the answer has: LiveKit may spell a field either way.
fn pick<'a>(value: &'a Value, names: &[&str]) -> Option<&'a Value> {
    names.iter().find_map(|name| value.get(*name)).filter(|found| !found.is_null())
}

fn unavailable() -> Error {
    Error(StatusCode::BAD_GATEWAY, "Live streaming did not answer. Try again shortly.".into())
}
