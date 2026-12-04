//! Verifies the ten-minute tokens the auth service signs (from akmrouter's `session.rs`).
use std::{
    collections::HashMap,
    sync::RwLock,
    time::{Duration, Instant},
};

use jsonwebtoken::{
    Algorithm, DecodingKey, Validation, decode, decode_header,
    jwk::{AlgorithmParameters, Jwk},
};
use serde::Deserialize;
use serde_json::Value;

// Must match `JWT_ISSUER` and `JWT_AUDIENCE` in services/api/src/auth.ts.
const ISSUER: &str = "tara";
const AUDIENCE: &str = "tara-core";

#[derive(Deserialize)]
pub struct Claims {
    pub sub: String,
    pub sid: String,
}
pub struct Jwt {
    jwks_url: Option<String>,
    keys: RwLock<HashMap<String, (Algorithm, DecodingKey)>>,
    fetched: tokio::sync::Mutex<Option<Instant>>,
}
impl Jwt {
    /// Verify tokens against the Better Auth JWKS endpoint (keys are cached and re-fetched on rotation).
    pub fn remote(url: String) -> Self {
        Self {
            jwks_url: Some(url),
            keys: RwLock::default(),
            fetched: tokio::sync::Mutex::new(None),
        }
    }
    /// A fixed key, for tests. Nothing is fetched.
    pub fn fixed(kid: &str, algorithm: Algorithm, key: DecodingKey) -> Self {
        Self {
            jwks_url: None,
            keys: RwLock::new(HashMap::from([(kid.to_string(), (algorithm, key))])),
            fetched: tokio::sync::Mutex::new(None),
        }
    }
    fn key(&self, kid: &str) -> Option<(Algorithm, DecodingKey)> {
        self.keys.read().ok()?.get(kid).cloned()
    }
    async fn refresh(&self, client: &reqwest::Client) -> bool {
        let Some(url) = &self.jwks_url else {
            return false;
        };
        let mut last = self.fetched.lock().await;
        if last.is_some_and(|t| t.elapsed() < Duration::from_secs(10)) {
            return false;
        }
        *last = Some(Instant::now());
        let Ok(response) = client.get(url).timeout(Duration::from_secs(5)).send().await else {
            tracing::warn!("could not fetch the auth JWKS");
            return false;
        };
        let Ok(set) = response.json::<Value>().await else {
            return false;
        };
        let mut keys = HashMap::new();
        for raw in set["keys"].as_array().into_iter().flatten() {
            let Ok(jwk) = serde_json::from_value::<Jwk>(raw.clone()) else {
                continue;
            };
            let Some(kid) = jwk.common.key_id.clone() else {
                continue;
            };
            let alg = match &jwk.algorithm {
                AlgorithmParameters::OctetKeyPair(_) => Algorithm::EdDSA,
                AlgorithmParameters::EllipticCurve(_) => Algorithm::ES256,
                AlgorithmParameters::RSA(_) => Algorithm::RS256,
                AlgorithmParameters::OctetKey(_) => continue,
            };
            if let Ok(key) = DecodingKey::from_jwk(&jwk) {
                keys.insert(kid, (alg, key));
            }
        }
        if keys.is_empty() {
            return false;
        }
        if let Ok(mut current) = self.keys.write() {
            *current = keys;
        }
        true
    }
    pub async fn verify(&self, client: &reqwest::Client, token: &str) -> Option<Claims> {
        let header = decode_header(token).ok()?;
        let kid = header.kid?;
        let mut found = self.key(&kid);
        if found.is_none() && self.refresh(client).await {
            found = self.key(&kid);
        }
        let (alg, key) = found?;
        // The key decides the algorithm; never trust the token's own header.
        if header.alg != alg {
            return None;
        }
        let mut validation = Validation::new(alg);
        validation.set_issuer(&[ISSUER]);
        validation.set_audience(&[AUDIENCE]);
        validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        decode::<Claims>(token, &key, &validation).ok().map(|d| d.claims)
    }
}
