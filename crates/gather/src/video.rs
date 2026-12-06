//! The video server (LiveKit). The core only makes rooms and signs passes; sound and picture never come through it.
use std::{
    collections::HashMap,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use hmac::{Hmac, Mac};
use jsonwebtoken::{EncodingKey, Header, encode};
use serde_json::{Value, json};
use sha2::Sha256;
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

/// People in one call.
pub const MAX_PEOPLE: u32 = 4;
/// A room closes this long after the last person leaves.
const EMPTY_SECONDS: u32 = 300;
/// How long a pass lets someone connect again.
const PASS_SECONDS: u64 = 2 * 60 * 60;

#[derive(Clone)]
pub struct Video {
    /// The `wss://` address browsers use; the same server answers over `https://`.
    url: String,
    key: String,
    secret: String,
    http: reqwest::Client,
}

/// What one person needs to be in one call.
#[derive(serde::Serialize)]
pub struct Pass {
    pub url: String,
    pub token: String,
}

impl Video {
    /// `None`, and calls are off, unless all three `LIVEKIT_*` values are set.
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
            tracing::error!(%error, "cannot sign a call pass");
            no_call()
        })
    }

    /// Who this is to the others in this call: the same on a second join, and not their account.
    fn identity(&self, code: &str, account: Uuid) -> String {
        let mut mac = Hmac::<Sha256>::new_from_slice(self.secret.as_bytes()).expect("any key length works");
        mac.update(code.as_bytes());
        mac.update(account.as_bytes());
        mac.finalize().into_bytes().iter().take(12).map(|byte| format!("{byte:02x}")).collect()
    }

    /// How many people are in each of these calls now. A call the server does not answer about is left out.
    pub(crate) async fn headcounts(&self, codes: &[String]) -> HashMap<String, u64> {
        let Ok(admin) = self.sign("tara-core", "Taraspace", 60, json!({"roomList": true})) else {
            return HashMap::new();
        };
        let names: Vec<String> = codes.iter().map(|code| format!("v2-{code}")).collect();
        let address = self.url.replacen("ws", "http", 1);
        let answer = self
            .http
            .post(format!("{}/twirp/livekit.RoomService/ListRooms", address.trim_end_matches('/')))
            .bearer_auth(admin)
            .timeout(Duration::from_secs(3))
            .json(&json!({"names": names}))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status);
        let rooms: Value = match answer {
            Ok(answer) => answer.json().await.unwrap_or_default(),
            Err(error) => {
                tracing::warn!(status = ?error.status(), "the video server did not list rooms");
                return HashMap::new();
            }
        };
        let mut counts: HashMap<String, u64> = codes.iter().map(|code| (code.clone(), 0)).collect();
        for room in rooms["rooms"].as_array().into_iter().flatten() {
            let people = room["num_participants"].as_u64().or_else(|| room["numParticipants"].as_u64()).unwrap_or(0);
            if let Some(code) = room["name"].as_str().and_then(|name| name.strip_prefix("v2-")) {
                counts.insert(code.to_string(), people);
            }
        }
        counts
    }

    pub(crate) async fn pass(&self, code: &str, account: Uuid, name: &str) -> Result<Pass> {
        let room = format!("v2-{code}");
        let admin = self.sign("tara-core", "Taraspace", 60, json!({"roomCreate": true}))?;
        let address = self.url.replacen("ws", "http", 1);
        // Making a room that exists returns it, so every join may ask, and the limit holds.
        let made = self
            .http
            .post(format!("{}/twirp/livekit.RoomService/CreateRoom", address.trim_end_matches('/')))
            .bearer_auth(admin)
            .json(&json!({"name": room, "max_participants": MAX_PEOPLE, "empty_timeout": EMPTY_SECONDS}))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status);
        if let Err(error) = made {
            tracing::error!(status = ?error.status(), "the video server refused to make a room");
            return Err(no_call());
        }
        let grant = json!({"room": room, "roomJoin": true, "canPublish": true, "canSubscribe": true, "canPublishData": true});
        Ok(Pass {
            url: self.url.clone(),
            token: self.sign(&self.identity(code, account), name, PASS_SECONDS, grant)?,
        })
    }
}

fn no_call() -> Error {
    Error(StatusCode::BAD_GATEWAY, "Could not open the call. Try again".into())
}
