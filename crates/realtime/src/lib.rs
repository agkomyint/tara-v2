//! Live pings through Supabase Realtime. A ping says only that something changed; the screen then reads it through
//! the core, so nothing private travels this way. Each member has a private channel, `inbox:<account id>`, which
//! the Supabase project's policies on `realtime.messages` open only to a token naming that account. The tokens are
//! signed here with our own key, which Supabase has the public half of. No Supabase data and no service key.
#![forbid(unsafe_code)]

use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{Json, Router, extract::State, http::HeaderMap, routing::get};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tara_auth::Auth;
use tara_db::Result;
use uuid::Uuid;

/// As long as a sign-in token: what someone who signed out can still hear is only that something changed.
const WATCH_SECONDS: u64 = 600;
const SEND_SECONDS: u64 = 60;
const SEND_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Clone)]
pub struct Realtime(Option<Arc<Inner>>);

struct Inner {
    client: reqwest::Client,
    url: String,
    /// Made to be seen by browsers: on its own it opens nothing.
    publishable_key: String,
    kid: String,
    signer: EncodingKey,
}

/// What a screen needs to listen for its own pings.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Watch {
    pub url: String,
    pub key: String,
    pub topic: String,
    pub token: String,
    /// Seconds since 1970.
    pub expires_at: u64,
}

#[derive(Deserialize)]
struct Jwk {
    kty: String,
    crv: String,
    kid: String,
    d: String,
    x: String,
    y: String,
}

#[derive(Serialize)]
struct Claims<'a> {
    sub: Uuid,
    role: &'a str,
    aud: &'a str,
    iss: String,
    iat: u64,
    exp: u64,
}

fn topic(account: Uuid) -> String {
    format!("inbox:{account}")
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|since| since.as_secs()).unwrap_or_default()
}

/// The signing library takes PKCS#8, and Supabase hands out a JWK. A P-256 key has one fixed shape.
fn signer(jwk: &str) -> Option<(String, EncodingKey)> {
    let jwk: Jwk = serde_json::from_str(jwk).ok()?;
    if jwk.kty != "EC" || jwk.crv != "P-256" || jwk.kid.is_empty() {
        return None;
    }
    let part = |text: &str| URL_SAFE_NO_PAD.decode(text).ok().filter(|bytes| bytes.len() == 32);
    let (d, x, y) = (part(&jwk.d)?, part(&jwk.x)?, part(&jwk.y)?);
    let der = [
        // PrivateKeyInfo, version 0, an EC key on P-256, then ECPrivateKey version 1 with its 32 secret bytes.
        &[0x30, 0x81, 0x87, 0x02, 0x01, 0x00, 0x30, 0x13][..],
        &[0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01],
        &[0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07],
        &[0x04, 0x6d, 0x30, 0x6b, 0x02, 0x01, 0x01, 0x04, 0x20],
        &d,
        // The public point, uncompressed.
        &[0xa1, 0x44, 0x03, 0x42, 0x00, 0x04],
        &x,
        &y,
    ]
    .concat();
    Some((jwk.kid, EncodingKey::from_ec_der(&der)))
}

impl Realtime {
    /// Nothing is sent and screens are told there is nothing to listen to.
    pub fn off() -> Self {
        Self(None)
    }

    /// On with `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_JWT_PRIVATE_JWK`.
    pub fn read(client: reqwest::Client, var: impl Fn(&str) -> Option<String>) -> Self {
        let (Some(url), Some(publishable_key), Some(jwk)) = (var("SUPABASE_URL"), var("SUPABASE_PUBLISHABLE_KEY"), var("SUPABASE_JWT_PRIVATE_JWK")) else {
            tracing::warn!("live updates are off: set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_JWT_PRIVATE_JWK");
            return Self::off();
        };
        let Some((kid, signer)) = signer(&jwk) else {
            tracing::error!("live updates are off: SUPABASE_JWT_PRIVATE_JWK is not a P-256 private JWK with a kid");
            return Self::off();
        };
        let url = url.trim_end_matches('/').to_owned();
        Self(Some(Arc::new(Inner {
            client,
            url,
            publishable_key,
            kid,
            signer,
        })))
    }

    pub fn on(&self) -> bool {
        self.0.is_some()
    }

    /// A short-lived way for this account, and no other, to listen. None while live updates are off.
    pub fn watch(&self, account: Uuid) -> Option<Watch> {
        let inner = self.0.as_deref()?;
        let expires_at = now() + WATCH_SECONDS;
        Some(Watch {
            url: inner.url.clone(),
            key: inner.publishable_key.clone(),
            topic: topic(account),
            token: inner.token(account, expires_at)?,
            expires_at,
        })
    }

    /// Tells these accounts' open screens that something changed. It returns at once, and a ping that cannot be
    /// sent is only logged: what happened has happened, and screens also reload when looked at again.
    pub fn ping(&self, accounts: impl IntoIterator<Item = Uuid>, payload: Value) {
        let Some(inner) = &self.0 else { return };
        for account in accounts {
            let (inner, payload) = (inner.clone(), payload.clone());
            tokio::spawn(async move { inner.send(account, payload).await });
        }
    }
}

impl Inner {
    fn token(&self, account: Uuid, expires_at: u64) -> Option<String> {
        let mut header = Header::new(Algorithm::ES256);
        header.kid = Some(self.kid.clone());
        let claims = Claims {
            sub: account,
            role: "authenticated",
            aud: "authenticated",
            iss: format!("{}/auth/v1", self.url),
            iat: now(),
            exp: expires_at,
        };
        encode(&header, &claims, &self.signer)
            .map_err(|error| tracing::error!(%error, "could not sign a realtime token"))
            .ok()
    }

    /// Sent as the recipient: the policy lets an account write only to its own channel.
    async fn send(&self, account: Uuid, payload: Value) {
        let Some(token) = self.token(account, now() + SEND_SECONDS) else { return };
        let sent = self
            .client
            .post(format!("{}/realtime/v1/api/broadcast", self.url))
            .header("apikey", &self.publishable_key)
            .bearer_auth(token)
            .timeout(SEND_TIMEOUT)
            .json(&json!({"messages": [{"topic": topic(account), "event": "ping", "payload": payload, "private": true}]}))
            .send()
            .await;
        match sent {
            Ok(response) if response.status().is_success() => {}
            Ok(response) => tracing::warn!(status = %response.status(), "a realtime ping was refused"),
            Err(error) => tracing::warn!(%error, "a realtime ping was not sent"),
        }
    }
}

#[derive(Clone)]
struct Routes {
    auth: Auth,
    realtime: Realtime,
}

/// `GET /v1/live`: sessions, Taraspace keys or Gateway keys (`orbits.live`), and only ever their own channel. It is not an app action, so the token
/// never reaches the model.
pub fn router(auth: Auth, realtime: Realtime) -> Router {
    Router::new().route("/v1/live", get(live)).with_state(Routes { auth, realtime })
}

async fn live(State(routes): State<Routes>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = routes.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_LIVE)).await?;
    Ok(Json(json!({"live": routes.realtime.watch(user.id)})))
}
