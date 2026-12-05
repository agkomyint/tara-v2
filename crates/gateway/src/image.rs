//! `POST /v1/images`: Stability's image tools on Bedrock, priced per image. Adapted from akmrouter.
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::response::Response;
use serde_json::{Map, Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway, bedrock,
    call::{self, answer, detached},
};

/// Stability's fields, passed on as they are. Anything else is refused rather than guessed at.
const FIELDS: &[&str] = &[
    "image",
    "mask",
    "init_image",
    "style_image",
    "prompt",
    "negative_prompt",
    "seed",
    "output_format",
    "left",
    "right",
    "up",
    "down",
    "creativity",
    "search_prompt",
    "select_prompt",
    "grow_mask",
    "style_preset",
    "control_strength",
    "fidelity",
    "composition_fidelity",
    "change_strength",
    "aspect_ratio",
];
const TIMEOUT: Duration = Duration::from_secs(150);

fn request_of(body: &Value) -> Result<Value> {
    let fields = body.as_object().ok_or_else(|| bad("The body must be a JSON object"))?;
    let mut request = Map::new();
    for (name, value) in fields {
        if name == "model" {
            continue;
        }
        if !FIELDS.contains(&name.as_str()) {
            return Err(bad(&format!("Unknown field `{name}`")));
        }
        if !matches!(value, Value::String(_) | Value::Number(_) | Value::Bool(_)) {
            return Err(bad(&format!("`{name}` must be a string, number or boolean")));
        }
        request.insert(name.clone(), value.clone());
    }
    Ok(Value::Object(request))
}

pub async fn images(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    let model = body.get("model").and_then(Value::as_str).ok_or_else(|| bad("model is required"))?.to_owned();
    let request = request_of(&body)?;
    let format = request.get("output_format").and_then(Value::as_str).unwrap_or("png").to_owned();
    let table = gateway.table();
    call::expect(&table, &model, "image")?;
    let cost = table.price(&model).and_then(|p| p.request_units).ok_or_else(call::unpriced)?;
    let mut meter = call::open(gateway, &user, &model, cost).await?;
    detached(async move {
        let replies = meter
            .call(&table, "image", TIMEOUT, |client, route, provider| {
                let url = bedrock::invoke_url(&provider.base, &route.upstream_model);
                Ok(vec![client.post(url).bearer_auth(&provider.key).json(&request)])
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let reply = replies.first().and_then(call::Reply::json).unwrap_or_default();
        let Some(image) = reply.pointer("/images/0").and_then(Value::as_str) else {
            // Stability returns no image, and why, when its safety filter blocks the result.
            let why = reply
                .get("finish_reasons")
                .and_then(Value::as_array)
                .and_then(|r| r.iter().find_map(Value::as_str));
            let message = format!("No image was made: {}. You were not charged.", why.unwrap_or("none was returned"));
            return Err(meter.refund(Error(StatusCode::UNPROCESSABLE_ENTITY, message)).await);
        };
        let created = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let payload = json!({"created": created, "model": model, "output_format": format,
            "seed": reply.pointer("/seeds/0"), "data": [{"b64_json": image}]});
        let id = meter.id();
        meter.charge(cost, None).await;
        Ok(answer(id, payload))
    })
    .await
}
