//! Who is calling. Two ways in: a signed-in person's short-lived token (apps), or an API key (programs).
//! The auth service owns sign-in; this crate only checks its tokens and owns `core.account` and `core.api_key`.
#![forbid(unsafe_code)]

mod jwt;
mod keys;

use std::sync::Arc;

use axum::http::{HeaderMap, header};
pub use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, encode};
pub use jwt::{Claims, Jwt};
pub use keys::{ApiKey, NewApiKey, add_key, builtin_key, list_keys, open, revoke_key, seal};

/// The header Taraspace sends with the built-in key, holding `CORE_API_KEY`: without it the built-in key is refused.
pub const SERVICE_HEADER: &str = "x-tara-service";

/// Taraspace's own secret, shared by the copies of the core and the auth service.
pub fn service_secret() -> Option<String> {
    std::env::var("CORE_API_KEY").ok().filter(|value| !value.is_empty())
}
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

/// Every API key starts with this, which is how the two kinds of credential are told apart.
pub const KEY_PREFIX: &str = "tara_";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Via {
    /// A person using one of Tara's apps.
    Session,
    /// A program holding an API key. It cannot manage the account and cannot spend free credit.
    Key,
    /// Taraspace's own chat, with the person's built-in key: billed like their apps, and not held to the per-key
    /// limit on calls at once, because chat already limits its own replies.
    Service,
}

#[derive(Clone, Debug)]
pub struct User {
    pub id: Uuid,
    pub role: String,
    pub via: Via,
}

#[derive(Clone)]
pub struct Auth {
    db: PgPool,
    client: reqwest::Client,
    jwt: Arc<Jwt>,
    keys: Arc<keys::Cache>,
}

fn unauthorized() -> Error {
    Error(StatusCode::UNAUTHORIZED, "Sign in or send a valid API key".into())
}

fn token(headers: &HeaderMap) -> Result<&str> {
    // The Anthropic SDK sends a key as `x-api-key`; everything else sends a Bearer token.
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .or_else(|| headers.get("x-api-key").and_then(|value| value.to_str().ok()))
        .ok_or_else(unauthorized)
}

impl Auth {
    pub fn new(db: PgPool, client: reqwest::Client, jwt: Jwt) -> Self {
        Self {
            db,
            client,
            jwt: Arc::new(jwt),
            keys: Arc::default(),
        }
    }

    /// A session token or an API key.
    pub async fn caller(&self, headers: &HeaderMap) -> Result<User> {
        let token = token(headers)?;
        if token.starts_with(KEY_PREFIX) {
            let (mut user, kind) = self.keys.check(&self.db, token).await?;
            if kind == "taraspace" {
                // The built-in key works only from Taraspace itself, which acts for the person as their apps do.
                let sent = headers.get(SERVICE_HEADER).and_then(|value| value.to_str().ok());
                match (sent, service_secret()) {
                    (Some(sent), Some(secret)) if sent.len() == secret.len() && sent.bytes().zip(secret.bytes()).fold(0, |d, (a, b)| d | (a ^ b)) == 0 => {
                        user.via = Via::Service;
                    }
                    _ => return Err(unauthorized()),
                }
            }
            Ok(user)
        } else {
            self.check_session(token).await
        }
    }

    /// Signed-in people only: account settings, keys and balances are out of an API key's reach.
    pub async fn session(&self, headers: &HeaderMap) -> Result<User> {
        let token = token(headers)?;
        if token.starts_with(KEY_PREFIX) {
            return Err(Error(StatusCode::FORBIDDEN, "Sign in to do this; API keys cannot".into()));
        }
        self.check_session(token).await
    }

    /// Another agent acting for a person: an access token for `audience` that carries `scope`, from an app the
    /// person still allows. Removing the app ends its access at once.
    pub async fn delegated(&self, headers: &HeaderMap, issuer: &str, audience: &str, scope: &str) -> Result<Uuid> {
        let token = headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .ok_or_else(unauthorized)?;
        let claims = self
            .jwt
            .verify_delegated(&self.client, token, issuer, audience)
            .await
            .ok_or_else(unauthorized)?;
        if !claims.scope.split(' ').any(|held| held == scope) {
            return Err(unauthorized());
        }
        let user = Uuid::parse_str(&claims.sub).map_err(|_| unauthorized())?;
        let row = sqlx::query(
            "SELECT a.active FROM public.oauth_consent c LEFT JOIN core.account a ON a.id = c.user_id
             WHERE c.user_id = $1 AND c.client_id = $2 LIMIT 1",
        )
        .bind(user)
        .bind(&claims.azp)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(unauthorized)?;
        match row.get::<Option<bool>, _>("active") {
            Some(true) => {}
            Some(false) => return Err(Error(StatusCode::FORBIDDEN, "This account is turned off".into())),
            None => {
                sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
                    .bind(user)
                    .execute(&self.db)
                    .await?;
            }
        }
        Ok(user)
    }

    /// The token must verify and its session must still exist, so signing out takes effect at once.
    async fn check_session(&self, token: &str) -> Result<User> {
        let claims = self.jwt.verify(&self.client, token).await.ok_or_else(unauthorized)?;
        let user = Uuid::parse_str(&claims.sub).map_err(|_| unauthorized())?;
        let session = Uuid::parse_str(&claims.sid).map_err(|_| unauthorized())?;
        let row = sqlx::query(
            "SELECT a.role, a.active FROM public.\"session\" s LEFT JOIN core.account a ON a.id = s.user_id
             WHERE s.id = $2 AND s.user_id = $1 AND s.expires_at > now()",
        )
        .bind(user)
        .bind(session)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(unauthorized)?;
        let role = match row.get::<Option<String>, _>("role") {
            Some(role) if row.get::<bool, _>("active") => role,
            Some(_) => return Err(Error(StatusCode::FORBIDDEN, "This account is turned off".into())),
            // First request from a new person: give them an account in the core.
            None => {
                sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
                    .bind(user)
                    .execute(&self.db)
                    .await?;
                "member".into()
            }
        };
        Ok(User {
            id: user,
            role,
            via: Via::Session,
        })
    }
}
