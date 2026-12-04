//! What happened to each request, for the logs people see and the ones admins watch. A failed write is logged
//! and never fails the request.
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct Generation {
    pub id: Uuid,
    pub account: Uuid,
    pub source: &'static str,
    pub model: String,
    pub provider: Option<String>,
    pub upstream_model: Option<String>,
    pub status: u16,
    pub latency_ms: i64,
    pub ttfb_ms: Option<i64>,
    pub attempts: i32,
    pub streamed: bool,
    pub error: Option<String>,
    pub provider_request_id: Option<String>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub cost: Option<i64>,
    pub finish_reason: Option<String>,
}

pub async fn generation(db: &PgPool, g: &Generation) {
    let result = sqlx::query(
        "INSERT INTO core.generation (id, account_id, source, model, provider, upstream_model, status, latency_ms,
            ttfb_ms, attempts, streamed, error, provider_request_id, input_tokens, output_tokens, reasoning_tokens,
            cost, finish_reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)",
    )
    .bind(g.id)
    .bind(g.account)
    .bind(g.source)
    .bind(&g.model)
    .bind(&g.provider)
    .bind(&g.upstream_model)
    .bind(i32::from(g.status))
    .bind(g.latency_ms)
    .bind(g.ttfb_ms)
    .bind(g.attempts)
    .bind(g.streamed)
    .bind(&g.error)
    .bind(&g.provider_request_id)
    .bind(g.input_tokens)
    .bind(g.output_tokens)
    .bind(g.reasoning_tokens)
    .bind(g.cost)
    .bind(&g.finish_reason)
    .execute(db)
    .await;
    if let Err(error) = result {
        tracing::error!(%error, "generation log failed");
    }
}

pub struct Attempt {
    pub generation: Uuid,
    pub attempt: i32,
    pub provider: String,
    pub upstream_model: String,
    pub status: u16,
    pub ttfb_ms: i64,
    pub error: Option<String>,
    pub provider_request_id: Option<String>,
}

/// Written off the response path: the caller should not wait on it.
pub fn attempt(db: &PgPool, a: Attempt) {
    let db = db.clone();
    tokio::spawn(async move {
        let result = sqlx::query(
            "INSERT INTO core.attempt (generation_id, attempt, provider, upstream_model, status, ttfb_ms, error, provider_request_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        )
        .bind(a.generation)
        .bind(a.attempt)
        .bind(a.provider)
        .bind(a.upstream_model)
        .bind(i32::from(a.status))
        .bind(a.ttfb_ms)
        .bind(a.error)
        .bind(a.provider_request_id)
        .execute(&db)
        .await;
        if let Err(error) = result {
            tracing::error!(%error, "attempt log failed");
        }
    });
}
