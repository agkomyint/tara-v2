//! GitHub App client for runners: App JWT, installation tokens, just-in-time runner configs, webhook
//! signatures and the OAuth check that links an installation to a Tara account.
//! Secrets: `RUNNER_GH_APP_ID`, `RUNNER_GH_APP_PRIVATE_KEY` (base64 of the PEM; the env sync rejects
//! newlines), `RUNNER_GH_WEBHOOK_SECRET`, `RUNNER_GH_CLIENT_ID`, `RUNNER_GH_CLIENT_SECRET`.
//! GitHub does not allow secret names that start with `GITHUB_`.
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const API: &str = "https://api.github.com";
const UA: &str = "tara-runners";

#[derive(Clone)]
pub struct GitHub {
    app_id: String,
    key: jsonwebtoken::EncodingKey,
    webhook_secret: String,
    client_id: String,
    client_secret: String,
}

#[derive(Debug)]
pub struct GhError {
    pub status: Option<u16>,
    pub message: String,
}

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

fn tokens() -> &'static Mutex<HashMap<i64, (String, Instant)>> {
    static T: OnceLock<Mutex<HashMap<i64, (String, Instant)>>> = OnceLock::new();
    T.get_or_init(Mutex::default)
}

/// Checks `X-Hub-Signature-256` (`sha256=<hex>`) over the raw body, in constant time.
pub fn valid_signature(secret: &str, body: &[u8], header: &str) -> bool {
    let Some(hex) = header.strip_prefix("sha256=") else {
        return false;
    };
    if hex.len() != 64 {
        return false;
    }
    let Ok(sig) = (0..32)
        .map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16))
        .collect::<Result<Vec<u8>, _>>()
    else {
        return false;
    };
    let mut m =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes any key length");
    m.update(body);
    m.verify_slice(&sig).is_ok()
}

impl GitHub {
    pub fn from_env() -> Option<Self> {
        let pem = base64::engine::general_purpose::STANDARD
            .decode(env("RUNNER_GH_APP_PRIVATE_KEY")?)
            .ok()?;
        let key = jsonwebtoken::EncodingKey::from_rsa_pem(&pem).ok()?;
        Some(Self {
            app_id: env("RUNNER_GH_APP_ID")?,
            key,
            webhook_secret: env("RUNNER_GH_WEBHOOK_SECRET")?,
            client_id: env("RUNNER_GH_CLIENT_ID")?,
            client_secret: env("RUNNER_GH_CLIENT_SECRET")?,
        })
    }

    pub fn webhook_secret(&self) -> &str {
        &self.webhook_secret
    }

    fn app_jwt(&self) -> Result<String, GhError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let claims = json!({"iat": now - 60, "exp": now + 540, "iss": self.app_id});
        jsonwebtoken::encode(
            &jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256),
            &claims,
            &self.key,
        )
        .map_err(|_| GhError {
            status: None,
            message: "could not sign the App token".into(),
        })
    }

    async fn send(req: reqwest::RequestBuilder) -> Result<Value, GhError> {
        let r = req
            .header("accept", "application/vnd.github+json")
            .header("x-github-api-version", "2022-11-28")
            .header("user-agent", UA)
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|e| GhError {
                status: None,
                message: e.without_url().to_string(),
            })?;
        let status = r.status();
        let v: Value = r.json().await.unwrap_or(Value::Null);
        if status.is_success() {
            Ok(v)
        } else {
            Err(GhError {
                status: Some(status.as_u16()),
                message: v["message"]
                    .as_str()
                    .unwrap_or("GitHub request failed")
                    .to_owned(),
            })
        }
    }

    /// An installation access token, cached until five minutes before it expires (they last an hour).
    pub async fn installation_token(
        &self,
        client: &reqwest::Client,
        installation: i64,
    ) -> Result<String, GhError> {
        if let Some((t, until)) = tokens().lock().unwrap().get(&installation)
            && *until > Instant::now()
        {
            return Ok(t.clone());
        }
        let v = Self::send(
            client
                .post(format!(
                    "{API}/app/installations/{installation}/access_tokens"
                ))
                .bearer_auth(self.app_jwt()?),
        )
        .await?;
        let token = v["token"].as_str().unwrap_or_default().to_owned();
        tokens().lock().unwrap().insert(
            installation,
            (token.clone(), Instant::now() + Duration::from_secs(55 * 60)),
        );
        Ok(token)
    }

    /// The installation as the App sees it (account login and type).
    pub async fn installation(
        &self,
        client: &reqwest::Client,
        installation: i64,
    ) -> Result<Value, GhError> {
        Self::send(
            client
                .get(format!("{API}/app/installations/{installation}"))
                .bearer_auth(self.app_jwt()?),
        )
        .await
    }

    /// A just-in-time runner for one repository: it takes exactly one job and deregisters itself.
    /// Returns (runner id, encoded JIT config).
    pub async fn jit_config(
        &self,
        client: &reqwest::Client,
        installation: i64,
        repo: &str,
        name: &str,
        label: &str,
    ) -> Result<(i64, String), GhError> {
        let token = self.installation_token(client, installation).await?;
        let v = Self::send(
            client
                .post(format!("{API}/repos/{repo}/actions/runners/generate-jitconfig"))
                .bearer_auth(token)
                .json(&json!({"name": name, "runner_group_id": 1, "labels": [label], "work_folder": "_work"})),
        )
        .await?;
        let config = v["encoded_jit_config"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        if config.is_empty() {
            return Err(GhError {
                status: None,
                message: "GitHub returned no runner config".into(),
            });
        }
        Ok((v["runner"]["id"].as_i64().unwrap_or(0), config))
    }

    /// Removes a runner registration that will never run (best effort; GitHub also expires them).
    pub async fn delete_runner(
        &self,
        client: &reqwest::Client,
        installation: i64,
        repo: &str,
        runner: i64,
    ) {
        let Ok(token) = self.installation_token(client, installation).await else {
            return;
        };
        let _ = Self::send(
            client
                .delete(format!("{API}/repos/{repo}/actions/runners/{runner}"))
                .bearer_auth(token),
        )
        .await;
    }

    /// Exchanges the OAuth code from the install redirect and returns the installation ids the GitHub user
    /// can access. The user token is used only for this and then dropped.
    pub async fn user_installations(
        &self,
        client: &reqwest::Client,
        code: &str,
    ) -> Result<Vec<i64>, GhError> {
        let r = client
            .post("https://github.com/login/oauth/access_token")
            .header("accept", "application/json")
            .header("user-agent", UA)
            .json(&json!({"client_id": self.client_id, "client_secret": self.client_secret, "code": code}))
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|e| GhError {
                status: None,
                message: e.without_url().to_string(),
            })?;
        let v: Value = r.json().await.unwrap_or(Value::Null);
        let Some(token) = v["access_token"].as_str() else {
            return Err(GhError {
                status: Some(401),
                message: "GitHub did not accept the sign-in code".into(),
            });
        };
        let mut ids = Vec::new();
        for page in 1..=10 {
            let v = Self::send(
                client
                    .get(format!("{API}/user/installations?per_page=100&page={page}"))
                    .bearer_auth(token),
            )
            .await?;
            let list = v["installations"].as_array().cloned().unwrap_or_default();
            ids.extend(list.iter().filter_map(|i| i["id"].as_i64()));
            if list.len() < 100 {
                break;
            }
        }
        Ok(ids)
    }
}

