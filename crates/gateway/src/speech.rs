//! `POST /v1/audio/speech` (OpenAI shape): text to speech with Amazon Polly, priced per character. The answer is
//! the audio itself. The text is never logged. Adapted from akmrouter.
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    http::header,
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway, REQUEST_ID,
    call::{self, detached},
    request::token_cost,
};

/// Polly's limit on billed characters in one request.
const MAX_INPUT_CHARS: usize = 3000;
const TIMEOUT: Duration = Duration::from_secs(60);

/// A few English voices and the Polly engines each one has.
const VOICES: [(&str, &[&str]); 8] = [
    ("Joanna", &["standard", "neural", "generative"]),
    ("Matthew", &["standard", "neural", "generative"]),
    ("Amy", &["standard", "neural", "generative"]),
    ("Ruth", &["neural", "generative"]),
    ("Stephen", &["neural", "generative"]),
    ("Danielle", &["neural", "generative"]),
    ("Gregory", &["neural"]),
    ("Brian", &["standard", "neural"]),
];

/// The voices a Polly engine can speak with.
pub fn voices(engine: &str) -> Vec<&'static str> {
    VOICES.iter().filter(|(_, engines)| engines.contains(&engine)).map(|(name, _)| *name).collect()
}

struct Request {
    model: String,
    voice: &'static str,
    input: String,
    /// Polly's OutputFormat and the answer's content type.
    format: (&'static str, &'static str),
}

/// What this does not support is refused, never ignored.
fn parse(body: &Value) -> Result<Request> {
    let fields = body.as_object().ok_or_else(|| bad("The body must be a JSON object"))?;
    let known = ["model", "input", "voice", "response_format", "speed"];
    if let Some(extra) = fields.keys().find(|k| !known.contains(&k.as_str())) {
        return Err(bad(&format!("Unsupported field `{extra}`")));
    }
    let asked = body.get("voice").and_then(Value::as_str).unwrap_or("Joanna");
    let voice = VOICES
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(asked))
        .map(|(name, _)| *name)
        .ok_or_else(|| bad(&format!("Unknown voice. Use one of: {}", VOICES.map(|v| v.0).join(", "))))?;
    let input = body.get("input").and_then(Value::as_str).unwrap_or_default().to_owned();
    if input.trim().is_empty() || input.chars().count() > MAX_INPUT_CHARS {
        return Err(bad(&format!("input must be 1 to {MAX_INPUT_CHARS} characters")));
    }
    let format = match body.get("response_format").and_then(Value::as_str).unwrap_or("mp3") {
        "mp3" => ("mp3", "audio/mpeg"),
        "ogg" | "opus" | "ogg_vorbis" => ("ogg_vorbis", "audio/ogg"),
        "pcm" => ("pcm", "audio/L16;rate=16000"),
        _ => return Err(bad("response_format must be mp3, ogg or pcm")),
    };
    if body.get("speed").is_some_and(|speed| speed.as_f64() != Some(1.0)) {
        return Err(bad("speed is not supported"));
    }
    Ok(Request {
        model: body.get("model").and_then(Value::as_str).unwrap_or("polly-neural").to_owned(),
        voice,
        input,
        format,
    })
}

pub async fn speech(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    let request = parse(&body)?;
    let table = gateway.table();
    call::expect(&table, &request.model, "speech")?;
    let (rate, _) = table.price(&request.model).and_then(|p| p.rates()).ok_or_else(call::unpriced)?;
    let routes = table.routes_for(&request.model, "speech");
    if routes.iter().any(|r| !voices(&r.upstream_model).contains(&request.voice)) {
        return Err(bad(&format!("Voice {} is not available for {}", request.voice, request.model)));
    }
    if !routes.iter().any(|r| gateway.provider_for(r).is_some()) {
        return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Text to speech is not set up".into()));
    }
    drop(routes);
    let cost = token_cost(request.input.chars().count() as i64, 0, rate, 0)
        .ok_or_else(|| bad("Request is too large"))?
        .max(1);
    let mut meter = call::open(gateway, &user, &request.model, cost).await?;
    detached(async move {
        let replies = meter
            .call(&table, "speech", TIMEOUT, |client, route, provider| {
                let body = json!({"Engine": route.upstream_model, "OutputFormat": request.format.0,
                    "Text": request.input, "TextType": "text", "VoiceId": request.voice});
                let payload = body.to_string().into_bytes();
                let base = provider.base.trim_end_matches('/');
                let host = base.split_once("://").map_or(base, |(_, rest)| rest);
                let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
                let date = tara_cloud::amz_date(now);
                let headers = [("content-type", "application/json"), ("host", host), ("x-amz-date", date.as_str())];
                let signed = tara_cloud::authorization(
                    &provider.key_id,
                    &provider.key,
                    &provider.region,
                    "polly",
                    "POST",
                    "/v1/speech",
                    &headers,
                    &payload,
                    &date,
                );
                Ok(vec![
                    client
                        .post(format!("{base}/v1/speech"))
                        .header(header::CONTENT_TYPE, "application/json")
                        .header("x-amz-date", &date)
                        .header(header::AUTHORIZATION, signed)
                        .body(payload),
                ])
            })
            .await;
        let audio = match replies {
            Ok(replies) => replies.into_iter().next().map(|r| r.body).unwrap_or_default(),
            Err(error) => return Err(meter.refund(error).await),
        };
        if audio.is_empty() {
            let error = Error(StatusCode::BAD_GATEWAY, "No audio came back. You were not charged.".into());
            return Err(meter.refund(error).await);
        }
        let id = meter.id();
        meter.charge(cost, None).await;
        let headers = [(header::CONTENT_TYPE, request.format.1), (header::CACHE_CONTROL, "no-cache, no-store")];
        Ok((headers, [(REQUEST_ID, id.to_string())], audio).into_response())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_requests() {
        let ok = parse(&json!({"input": "hi", "voice": "joanna", "response_format": "opus"})).unwrap();
        assert_eq!((ok.model.as_str(), ok.voice, ok.format.0), ("polly-neural", "Joanna", "ogg_vorbis"));
        for wrong in [
            json!({"input": ""}),
            json!({"input": "x".repeat(MAX_INPUT_CHARS + 1)}),
            json!({"input": "hi", "voice": "alloy"}),
            json!({"input": "hi", "response_format": "flac"}),
            json!({"input": "hi", "speed": 1.5}),
            json!({"input": "hi", "instructions": "whisper"}),
        ] {
            assert!(parse(&wrong).is_err(), "{wrong}");
        }
        assert!(!voices("generative").contains(&"Gregory"));
    }
}
