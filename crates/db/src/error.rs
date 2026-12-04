pub use axum::http::StatusCode;
use axum::{
    Json,
    response::{IntoResponse, Response},
};
use serde_json::json;

/// What a request failed with. The message is shown to the caller, so it never carries internal detail.
#[derive(Debug)]
pub struct Error(pub StatusCode, pub String);

pub type Result<T> = std::result::Result<T, Error>;

pub fn bad(message: &str) -> Error {
    Error(StatusCode::BAD_REQUEST, message.into())
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        // The shape OpenAI clients read.
        let body = json!({"error": {"message": self.1, "type": "tara_error", "code": self.0.as_u16()}});
        (self.0, Json(body)).into_response()
    }
}

impl From<sqlx::Error> for Error {
    fn from(error: sqlx::Error) -> Self {
        tracing::error!(%error, "database operation failed");
        Self(StatusCode::INTERNAL_SERVER_ERROR, "Database operation failed".into())
    }
}
