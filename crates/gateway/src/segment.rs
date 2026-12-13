//! `POST /v1/images/segment` (Meta's SAM) and `POST /v1/audio/transcriptions` (Meta's voice model), each priced
//! per request. A raw first version: the answer is Meta's own, passed on without reading it. Contents are never logged.
use std::{sync::Arc, time::Duration};

use axum::response::Response;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tara_auth::User;
use tara_db::{Result, bad};

use crate::{
    Gateway,
    call::{self, answer, detached},
};

const SEGMENT_TIMEOUT: Duration = Duration::from_secs(60);
const TRANSCRIBE_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_CONCEPT: usize = 200;
const MAX_AUDIO_BYTES: usize = 16 * 1024 * 1024;

fn only(body: &Value, allowed: &[&str]) -> Result<()> {
    let fields = body.as_object().ok_or_else(|| bad("The body must be a JSON object"))?;
    match fields.keys().find(|name| !allowed.contains(&name.as_str())) {
        Some(name) => Err(bad(&format!("Unknown field `{name}`"))),
        None => Ok(()),
    }
}

/// The picture as a data URL: a bare base64 string is taken as a JPEG.
fn picture(image: &str) -> Result<String> {
    let url = if image.starts_with("data:image/") {
        image.to_owned()
    } else {
        format!("data:image/jpeg;base64,{image}")
    };
    let data = url.split_once(',').map_or("", |(_, data)| data);
    if data.is_empty() || STANDARD.decode(data).is_err() {
        return Err(bad("image must be base64"));
    }
    Ok(url)
}

/// What Meta's Responses API takes for one thing to find in one picture.
fn segment_request(body: &Value, upstream: &str) -> Result<Value> {
    only(body, &["model", "image", "concept", "include_confidence"])?;
    let concept = body.get("concept").and_then(Value::as_str).map(str::trim).filter(|c| !c.is_empty());
    let concept = concept.ok_or_else(|| bad("concept is required"))?;
    if concept.chars().count() > MAX_CONCEPT {
        return Err(bad("concept is too long"));
    }
    let image = picture(body.get("image").and_then(Value::as_str).ok_or_else(|| bad("image is required"))?)?;
    let confidence = body.get("include_confidence").and_then(Value::as_bool).unwrap_or(true);
    Ok(json!({"model": upstream, "metadata": {"include_confidence": confidence.to_string()},
        "input": [{"type": "message", "role": "user", "content": [
            {"type": "input_text", "text": concept},
            {"type": "input_image", "image_url": image}]}]}))
}

pub async fn segment(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    let model = body.get("model").and_then(Value::as_str).ok_or_else(|| bad("model is required"))?.to_owned();
    let table = gateway.table();
    call::expect(&table, &model, "segment")?;
    let cost = table.price(&model).and_then(|p| p.request_units).ok_or_else(call::unpriced)?;
    // Checked once against the first route's name; each route is built again with its own below.
    segment_request(&body, &model)?;
    let mut meter = call::open(gateway, &user, &model, cost).await?;
    detached(async move {
        let replies = meter
            .call(&table, "segment", SEGMENT_TIMEOUT, |client, route, provider| {
                let sent = segment_request(&body, &route.upstream_model)?;
                let url = format!("{}/responses", provider.base.trim_end_matches('/'));
                Ok(vec![client.post(url).bearer_auth(&provider.key).json(&sent)])
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let reply = replies.first().and_then(call::Reply::json).unwrap_or_default();
        let Some(text) = reply.pointer("/output/0/content/0/text").and_then(Value::as_str) else {
            let error = tara_db::Error(tara_db::StatusCode::BAD_GATEWAY, "Nothing was found back. You were not charged.".into());
            return Err(meter.refund(error).await);
        };
        let payload = json!({"model": model, "output": text, "usage": reply.get("usage")});
        let id = meter.id();
        meter.charge(cost, None).await;
        Ok(answer(id, payload))
    })
    .await
}

/// The multipart form Meta's `/asr/transcribe` takes: a JSON `request` part and the `audio` part.
fn form(boundary: &str, request: &Value, audio: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(audio.len() + 512);
    let head =
        |name: &str, extra: &str, kind: &str| format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"{extra}\r\nContent-Type: {kind}\r\n\r\n");
    out.extend(head("request", "", "application/json").bytes());
    out.extend(request.to_string().bytes());
    out.extend(b"\r\n");
    out.extend(head("audio", "; filename=\"audio.wav\"", "audio/wav").bytes());
    out.extend(audio);
    out.extend(format!("\r\n--{boundary}--\r\n").bytes());
    out
}

pub async fn transcribe(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    only(&body, &["model", "audio", "diarize"])?;
    let model = body.get("model").and_then(Value::as_str).ok_or_else(|| bad("model is required"))?.to_owned();
    let audio = body.get("audio").and_then(Value::as_str).ok_or_else(|| bad("audio is required (base64 WAV)"))?;
    let audio = STANDARD.decode(audio).map_err(|_| bad("audio must be base64"))?;
    if audio.is_empty() || audio.len() > MAX_AUDIO_BYTES {
        return Err(bad("audio must be a WAV of up to 16 MB"));
    }
    let mode = if body.get("diarize").and_then(Value::as_bool).unwrap_or(true) {
        "DIARIZATION"
    } else {
        "TRANSCRIPTION"
    };
    let table = gateway.table();
    call::expect(&table, &model, "transcribe")?;
    let cost = table.price(&model).and_then(|p| p.request_units).ok_or_else(call::unpriced)?;
    let mut meter = call::open(gateway, &user, &model, cost).await?;
    detached(async move {
        let boundary = format!("tara{}", meter.id().simple());
        let replies = meter
            .call(&table, "transcribe", TRANSCRIBE_TIMEOUT, |client, route, provider| {
                let request = json!({"model": route.upstream_model, "mode": mode, "audioEncoding": "WAV"});
                let url = format!("{}/asr/transcribe", provider.base.trim_end_matches('/'));
                Ok(vec![
                    client
                        .post(url)
                        .bearer_auth(&provider.key)
                        .header("content-type", format!("multipart/form-data; boundary={boundary}"))
                        .body(form(&boundary, &request, &audio)),
                ])
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let reply = replies.first().and_then(call::Reply::json).unwrap_or_default();
        let payload = json!({"model": model, "text": reply.get("transcript"), "duration_ms": reply.get("audioDurationMs"),
            "turns": reply.get("turns")});
        let id = meter.id();
        meter.charge(cost, None).await;
        Ok(answer(id, payload))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_segment_request_needs_a_concept_and_a_picture() {
        assert!(segment_request(&json!({"image": "AAAA"}), "sam-3.1").is_err());
        assert!(segment_request(&json!({"concept": "car"}), "sam-3.1").is_err());
        assert!(segment_request(&json!({"concept": "car", "image": "AAAA", "extra": 1}), "sam-3.1").is_err());
        assert!(segment_request(&json!({"concept": "car", "image": "not base64!"}), "sam-3.1").is_err());
        let sent = segment_request(&json!({"concept": "car", "image": "AAAA"}), "sam-3.1").unwrap();
        assert_eq!(sent["input"][0]["content"][1]["image_url"], "data:image/jpeg;base64,AAAA");
        assert_eq!(sent["model"], "sam-3.1");
    }

    #[test]
    fn the_form_holds_the_request_and_the_audio() {
        let body = form("b", &json!({"mode": "X"}), b"RIFF");
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"request\"") && text.contains("name=\"audio\"") && text.ends_with("--b--\r\n"));
    }
}
