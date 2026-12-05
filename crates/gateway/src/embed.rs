//! `POST /v1/embeddings` (OpenAI shape) and `POST /v1/rerank` (Cohere shape), on Bedrock `InvokeModel`.
//! Embeddings are priced per input token. Rerank is priced per search, one search being up to 100 documents.
//! Adapted from akmrouter.
use std::{sync::Arc, time::Duration};

use axum::response::Response;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway, bedrock,
    call::{self, answer, detached},
    request::token_cost,
};

/// Cohere takes at most 96 texts per call; the same cap bounds a Titan fan-out.
const MAX_INPUTS: usize = 96;
const MAX_INPUT_BYTES: usize = 600_000;
const DOCS_PER_SEARCH: usize = 100;
const MAX_DOCUMENTS: usize = 1000;
const MAX_QUERY_BYTES: usize = 8_000;
const TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, PartialEq)]
enum Family {
    Titan,
    CohereV3,
    CohereV4,
}

fn family(upstream: &str) -> Option<Family> {
    if upstream.starts_with("amazon.titan-embed-text") {
        Some(Family::Titan)
    } else if upstream.starts_with("cohere.embed-v4") {
        Some(Family::CohereV4)
    } else if upstream.starts_with("cohere.embed-") {
        Some(Family::CohereV3)
    } else {
        None
    }
}

fn unsupported() -> Error {
    bad("Unsupported embedding model")
}

fn model_of(body: &Value) -> Result<String> {
    body.get("model")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| bad("model is required"))
}

/// OpenAI `input`: one string or an array of strings. Token-id arrays are not supported.
fn inputs(body: &Value) -> Result<Vec<String>> {
    let wrong = || bad("input must be a string or a nonempty array of strings");
    let list: Vec<String> = match body.get("input") {
        Some(Value::String(text)) => vec![text.clone()],
        Some(Value::Array(items)) if !items.is_empty() => items.iter().map(|v| v.as_str().map(str::to_owned)).collect::<Option<_>>().ok_or_else(wrong)?,
        _ => return Err(wrong()),
    };
    if list.len() > MAX_INPUTS {
        return Err(bad("At most 96 inputs per request"));
    }
    if list.iter().any(|t| t.trim().is_empty()) {
        return Err(bad("input must not contain empty strings"));
    }
    if list.iter().map(String::len).sum::<usize>() > MAX_INPUT_BYTES {
        return Err(bad("input is too large"));
    }
    Ok(list)
}

/// Request bodies for one route. Titan takes a single text per call, Cohere a batch.
fn embed_requests(family: Family, texts: &[String], dimensions: Option<u64>, input_type: &str) -> Result<Vec<Value>> {
    Ok(match family {
        Family::Titan => {
            if dimensions.is_some_and(|d| ![256, 512, 1024].contains(&d)) {
                return Err(bad("dimensions must be 256, 512 or 1024 for this model"));
            }
            texts
                .iter()
                .map(|text| {
                    let mut body = json!({"inputText": text, "normalize": true});
                    if let Some(d) = dimensions {
                        body["dimensions"] = json!(d);
                    }
                    body
                })
                .collect()
        }
        Family::CohereV3 => {
            if dimensions.is_some() {
                return Err(bad("This model has a fixed vector size; leave out dimensions"));
            }
            vec![json!({"texts": texts, "input_type": input_type})]
        }
        Family::CohereV4 => {
            if dimensions.is_some_and(|d| ![256, 512, 1024, 1536].contains(&d)) {
                return Err(bad("dimensions must be 256, 512, 1024 or 1536 for this model"));
            }
            let mut body = json!({"texts": texts, "input_type": input_type, "embedding_types": ["float"]});
            if let Some(d) = dimensions {
                body["output_dimension"] = json!(d);
            }
            vec![body]
        }
    })
}

fn floats(value: &Value) -> Option<Vec<f32>> {
    value.as_array()?.iter().map(|x| x.as_f64().map(|f| f as f32)).collect()
}

fn parse_embeddings(family: Family, responses: &[Value]) -> Option<Vec<Vec<f32>>> {
    match family {
        Family::Titan => responses.iter().map(|r| floats(r.get("embedding")?)).collect(),
        Family::CohereV3 => responses.first()?.get("embeddings")?.as_array()?.iter().map(floats).collect(),
        Family::CohereV4 => responses.first()?.pointer("/embeddings/float")?.as_array()?.iter().map(floats).collect(),
    }
}

/// The OpenAI Python client asks for base64 by default: little-endian f32 bytes.
fn base64_f32(vector: &[f32]) -> String {
    STANDARD.encode(vector.iter().flat_map(|f| f.to_le_bytes()).collect::<Vec<_>>())
}

fn unusable() -> Error {
    Error(
        StatusCode::BAD_GATEWAY,
        "The provider returned an invalid response. You were not charged.".into(),
    )
}

pub async fn embeddings(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    let model = model_of(&body)?;
    let texts = inputs(&body)?;
    let base64 = match body.get("encoding_format").and_then(Value::as_str) {
        None | Some("float") => false,
        Some("base64") => true,
        Some(_) => return Err(bad("encoding_format must be float or base64")),
    };
    let dimensions = match body.get("dimensions") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_u64().ok_or_else(|| bad("dimensions must be a positive integer"))?),
    };
    // An extension: Cohere wants to know whether a text is a stored document or a search query.
    let input_type = match body.get("input_type").and_then(Value::as_str) {
        None => "search_document".to_owned(),
        Some(t @ ("search_document" | "search_query" | "classification" | "clustering")) => t.to_owned(),
        Some(_) => return Err(bad("input_type must be search_document, search_query, classification or clustering")),
    };
    let table = gateway.table();
    call::expect(&table, &model, "embedding")?;
    let (rate, _) = table.price(&model).and_then(|p| p.rates()).ok_or_else(call::unpriced)?;
    // Refused before any credit is held.
    for route in table.routes_for(&model, "embedding") {
        let family = family(&route.upstream_model).ok_or_else(unsupported)?;
        embed_requests(family, &texts, dimensions, &input_type)?;
    }
    let bytes: usize = texts.iter().map(String::len).sum();
    let held = token_cost(bytes as i64 / 2 + 16 * texts.len() as i64, 0, rate, 0)
        .ok_or_else(|| bad("Request is too large"))?
        .max(1);
    let mut meter = call::open(gateway, &user, &model, held).await?;
    detached(async move {
        let replies = meter
            .call(&table, "embedding", TIMEOUT, |client, route, provider| {
                let family = family(&route.upstream_model).ok_or_else(unsupported)?;
                let url = bedrock::invoke_url(&provider.base, &route.upstream_model);
                Ok(embed_requests(family, &texts, dimensions, &input_type)?
                    .iter()
                    .map(|body| client.post(&url).bearer_auth(&provider.key).json(body))
                    .collect())
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let answered = meter.upstream_model().and_then(family);
        let jsons: Option<Vec<Value>> = replies.iter().map(call::Reply::json).collect();
        let vectors = jsons
            .zip(answered)
            .and_then(|(jsons, family)| parse_embeddings(family, &jsons))
            .filter(|v| v.len() == texts.len());
        let Some(vectors) = vectors else {
            return Err(meter.refund(unusable()).await);
        };
        // Bedrock reports input tokens in a header. If one is ever missing, the hold is billed rather than nothing.
        let tokens: Option<i64> = replies
            .iter()
            .map(|r| r.headers.get("x-amzn-bedrock-input-token-count")?.to_str().ok()?.parse::<i64>().ok())
            .sum();
        let cost = match tokens {
            Some(tokens) => token_cost(tokens, 0, rate, 0).unwrap_or(held).max(1),
            None => held,
        };
        let data: Vec<Value> = vectors
            .iter()
            .enumerate()
            .map(|(index, vector)| {
                let embedding = if base64 { json!(base64_f32(vector)) } else { json!(vector) };
                json!({"object": "embedding", "index": index, "embedding": embedding})
            })
            .collect();
        let id = meter.id();
        meter.charge(cost, tokens).await;
        let tokens = tokens.unwrap_or(0);
        let payload = json!({"object": "list", "data": data, "model": model,
            "usage": {"prompt_tokens": tokens, "total_tokens": tokens}});
        Ok(answer(id, payload))
    })
    .await
}

/// `documents` items are strings or `{"text": "..."}` objects.
fn documents(body: &Value) -> Result<Vec<String>> {
    let list = body
        .get("documents")
        .and_then(Value::as_array)
        .filter(|d| !d.is_empty())
        .ok_or_else(|| bad("documents must be a nonempty array"))?;
    if list.len() > MAX_DOCUMENTS {
        return Err(bad("At most 1000 documents per request"));
    }
    let docs: Vec<String> = list
        .iter()
        .map(|d| match d {
            Value::String(s) => Some(s.clone()),
            Value::Object(_) => d.get("text").and_then(Value::as_str).map(str::to_owned),
            _ => None,
        })
        .collect::<Option<_>>()
        .ok_or_else(|| bad("Each document must be a string or an object with a text field"))?;
    if docs.iter().any(|d| d.trim().is_empty()) {
        return Err(bad("documents must not be empty"));
    }
    if docs.iter().map(String::len).sum::<usize>() > MAX_INPUT_BYTES * 3 {
        return Err(bad("documents are too large"));
    }
    Ok(docs)
}

fn searches(documents: usize) -> i64 {
    documents.div_ceil(DOCS_PER_SEARCH).max(1) as i64
}

pub async fn rerank(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    let model = model_of(&body)?;
    let query = body
        .get("query")
        .and_then(Value::as_str)
        .filter(|q| !q.trim().is_empty() && q.len() <= MAX_QUERY_BYTES)
        .ok_or_else(|| bad("query must be a nonempty string"))?
        .to_owned();
    let docs = documents(&body)?;
    let top_n = match body.get("top_n") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_u64().filter(|n| *n >= 1).ok_or_else(|| bad("top_n must be a positive integer"))?),
    };
    let return_documents = body.get("return_documents").and_then(Value::as_bool).unwrap_or(false);
    let table = gateway.table();
    call::expect(&table, &model, "rerank")?;
    let per_search = table.price(&model).and_then(|p| p.request_units).ok_or_else(call::unpriced)?;
    let units = searches(docs.len());
    let cost = per_search.checked_mul(units).ok_or_else(|| bad("Request is too large"))?;
    let mut meter = call::open(gateway, &user, &model, cost).await?;
    detached(async move {
        let replies = meter
            .call(&table, "rerank", TIMEOUT, |client, route, provider| {
                let mut body = json!({"api_version": 2, "query": query, "documents": docs});
                if let Some(n) = top_n {
                    body["top_n"] = json!(n);
                }
                let url = bedrock::invoke_url(&provider.base, &route.upstream_model);
                Ok(vec![client.post(url).bearer_auth(&provider.key).json(&body)])
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let results = replies.first().and_then(call::Reply::json).and_then(|j| j.get("results")?.as_array().cloned());
        let Some(results) = results else {
            return Err(meter.refund(unusable()).await);
        };
        let items: Vec<Value> = results
            .iter()
            .map(|result| {
                let index = result.get("index").and_then(Value::as_u64).unwrap_or(0);
                let mut item = json!({"index": index, "relevance_score": result.get("relevance_score")});
                if return_documents && let Some(document) = docs.get(index as usize) {
                    item["document"] = json!({"text": document});
                }
                item
            })
            .collect();
        let id = meter.id();
        meter.charge(cost, None).await;
        Ok(answer(
            id,
            json!({"id": id, "model": model, "results": items, "meta": {"billed_units": {"search_units": units}}}),
        ))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_family_from_upstream_id() {
        assert_eq!(family("amazon.titan-embed-text-v2:0"), Some(Family::Titan));
        assert_eq!(family("cohere.embed-english-v3"), Some(Family::CohereV3));
        assert_eq!(family("cohere.embed-v4:0"), Some(Family::CohereV4));
        assert_eq!(family("amazon.nova-micro-v1:0"), None);
    }

    #[test]
    fn input_accepts_a_string_or_strings_only() {
        assert_eq!(inputs(&json!({"input": "a"})).unwrap(), vec!["a"]);
        assert_eq!(inputs(&json!({"input": ["a", "b"]})).unwrap().len(), 2);
        for wrong in [json!({"input": []}), json!({"input": [[1, 2]]}), json!({"input": ["a", " "]}), json!({})] {
            assert!(inputs(&wrong).is_err());
        }
        let many: Vec<String> = (0..97).map(|i| i.to_string()).collect();
        assert!(inputs(&json!({"input": many})).is_err());
    }

    #[test]
    fn titan_sends_one_call_per_text_and_cohere_one_batch() {
        let texts = vec!["a".to_string(), "b".to_string()];
        assert_eq!(embed_requests(Family::Titan, &texts, Some(256), "x").unwrap().len(), 2);
        let batch = embed_requests(Family::CohereV3, &texts, None, "search_query").unwrap();
        assert_eq!((batch.len(), &batch[0]["input_type"]), (1, &json!("search_query")));
        let v4 = embed_requests(Family::CohereV4, &texts, Some(512), "search_document").unwrap();
        assert_eq!(v4[0]["output_dimension"], 512);
        assert!(embed_requests(Family::Titan, &texts, Some(300), "x").is_err());
        assert!(embed_requests(Family::CohereV3, &texts, Some(512), "x").is_err());
    }

    #[test]
    fn reads_each_answer_shape() {
        let titan = [json!({"embedding": [0.5, 1.0]}), json!({"embedding": [2.0, 3.0]})];
        assert_eq!(parse_embeddings(Family::Titan, &titan).unwrap().len(), 2);
        let v3 = [json!({"embeddings": [[1.0, 2.0], [3.0, 4.0]]})];
        assert_eq!(parse_embeddings(Family::CohereV3, &v3).unwrap()[1], vec![3.0, 4.0]);
        assert!(parse_embeddings(Family::CohereV4, &[json!({"embeddings": {"float": [[1.0]]}})]).is_some());
        assert!(parse_embeddings(Family::CohereV4, &v3).is_none());
        assert_eq!(base64_f32(&[1.0, 2.0]), "AACAPwAAAEA=");
    }

    #[test]
    fn rerank_documents_and_searches() {
        assert_eq!(documents(&json!({"documents": ["a", {"text": "b"}]})).unwrap(), vec!["a", "b"]);
        for wrong in [json!({"documents": []}), json!({"documents": [1]}), json!({"documents": [{"title": "x"}]})] {
            assert!(documents(&wrong).is_err());
        }
        assert_eq!([1, 100, 101, 350].map(searches), [1, 1, 2, 4]);
    }
}
