//! Who may not see or claim a promotion. These refusals come before any database work, so none is connected.
use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use jsonwebtoken::{Algorithm, DecodingKey};
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_promotions::{Promotions, router};
use tower::ServiceExt;
use uuid::Uuid;

async fn ask(method: &str, uri: &str, token: Option<&str>) -> StatusCode {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(b"unused")),
    );
    let mut request = Request::builder().method(method).uri(uri);
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    router(Promotions { db, auth })
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap()
        .status()
}

#[tokio::test]
async fn nobody_bad_tokens_and_api_keys_are_refused() {
    let claim = format!("/v1/promotions/{}/claim", Uuid::new_v4());
    for (method, uri) in [("GET", "/v1/promotions"), ("POST", claim.as_str())] {
        assert_eq!(ask(method, uri, None).await, StatusCode::UNAUTHORIZED, "{uri}");
        assert_eq!(ask(method, uri, Some("not-a-token")).await, StatusCode::UNAUTHORIZED, "{uri}");
        // Credit is for people signed in: no key of any kind claims it.
        for key in ["tara_gw_0123456789abcdef", "tara_sp_0123456789abcdef"] {
            assert_eq!(ask(method, uri, Some(key)).await, StatusCode::FORBIDDEN, "{uri} {key}");
        }
    }
}
