//! `GET /v1/search`: web search, priced per request. `provider=tara` (our SearXNG, the default) or `exa`; the one
//! asked for is the one that answers and is billed. What was searched for is never logged. Adapted from akmrouter.
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway,
    call::{self, detached},
};

const MAX_QUERY_BYTES: usize = 400;
const MAX_RESULTS: usize = 50;
const DEFAULT_RESULTS: usize = 10;
/// Exa's price covers up to this many results.
const EXA_MAX_RESULTS: usize = 10;
const CATEGORIES: &[&str] = &["general", "images", "news", "videos", "science", "it", "files"];
const TIME_RANGES: &[(&str, u64)] = &[("day", 1), ("week", 7), ("month", 30), ("year", 365)];
const TIMEOUT: Duration = Duration::from_secs(25);

struct Search {
    exa: bool,
    query: String,
    /// Query string for SearXNG.
    params: Vec<(&'static str, String)>,
    /// Body for Exa.
    body: Value,
    limit: usize,
}

/// `YYYY-MM-DD` this many days ago, for Exa's `startPublishedDate`.
fn days_ago(days: u64) -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let date = tara_cloud::amz_date(now.saturating_sub(days * 86_400));
    format!("{}-{}-{}T00:00:00.000Z", &date[..4], &date[4..6], &date[6..8])
}

/// What a provider does not support is refused, never ignored.
fn parse(q: &HashMap<String, String>) -> Result<Search> {
    const KNOWN: [&str; 7] = ["q", "provider", "categories", "language", "pageno", "time_range", "limit"];
    if let Some(extra) = q.keys().find(|k| !KNOWN.contains(&k.as_str())) {
        return Err(bad(&format!("Unknown parameter `{extra}`")));
    }
    let exa = match q.get("provider").map(String::as_str) {
        None | Some("tara") => false,
        Some("exa") => true,
        Some(_) => return Err(bad("provider must be tara or exa")),
    };
    let query = q
        .get("q")
        .map(|v| v.trim())
        .filter(|v| !v.is_empty() && v.len() <= MAX_QUERY_BYTES)
        .ok_or_else(|| bad("q must be a nonempty string of at most 400 bytes"))?
        .to_owned();
    let most = if exa { EXA_MAX_RESULTS } else { MAX_RESULTS };
    let limit = match q.get("limit") {
        None => DEFAULT_RESULTS,
        Some(l) => l
            .parse()
            .ok()
            .filter(|n| (1..=most).contains(n))
            .ok_or_else(|| bad(&format!("limit must be between 1 and {most}")))?,
    };
    let time_range = match q.get("time_range") {
        None => None,
        Some(t) => Some(
            TIME_RANGES
                .iter()
                .find(|(name, _)| name == t)
                .ok_or_else(|| bad("time_range must be day, week, month or year"))?,
        ),
    };
    let category = q.get("categories").map(String::as_str);
    let mut params = vec![("q", query.clone()), ("format", "json".to_owned())];
    let mut body = json!({"query": query, "numResults": limit, "contents": {"highlights": {"maxCharacters": 500}}});
    if exa {
        if let Some(name) = ["language", "pageno"].into_iter().find(|name| q.contains_key(*name)) {
            return Err(bad(&format!("`{name}` is not supported by provider exa")));
        }
        match category {
            None | Some("general") => {}
            Some("news") => body["category"] = json!("news"),
            Some(_) => return Err(bad("categories must be general or news for provider exa")),
        }
        if let Some((_, days)) = time_range {
            body["startPublishedDate"] = json!(days_ago(*days));
        }
    } else {
        if let Some(category) = category {
            if !CATEGORIES.contains(&category) {
                return Err(bad("categories must be one of general, images, news, videos, science, it, files"));
            }
            params.push(("categories", category.to_owned()));
        }
        if let Some(language) = q.get("language") {
            let odd = !language.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
            if language.is_empty() || language.len() > 12 || odd {
                return Err(bad("language must look like en or en-US"));
            }
            params.push(("language", language.clone()));
        }
        if let Some(page) = q.get("pageno") {
            let page: u32 = page
                .parse()
                .ok()
                .filter(|n| (1..=10).contains(n))
                .ok_or_else(|| bad("pageno must be between 1 and 10"))?;
            params.push(("pageno", page.to_string()));
        }
        if let Some((name, _)) = time_range {
            params.push(("time_range", (*name).to_owned()));
        }
    }
    Ok(Search {
        exa,
        query,
        params,
        body,
        limit,
    })
}

/// One shape for both providers, with only what a caller needs.
fn shape(raw: &Value, exa: bool, limit: usize) -> Option<Value> {
    let results: Vec<Value> = raw
        .get("results")?
        .as_array()?
        .iter()
        .take(limit)
        .map(|r| {
            let published = r.get("publishedDate");
            let mut item = json!({"title": r.get("title"), "url": r.get("url"), "score": r.get("score"),
                "published_date": published});
            if exa {
                let highlights = r.get("highlights").and_then(Value::as_array).into_iter().flatten();
                item["content"] = json!(highlights.filter_map(Value::as_str).collect::<Vec<_>>().join(" … "));
                item["engine"] = json!("exa");
                item["engines"] = json!(["exa"]);
            } else {
                item["content"] = json!(r.get("content"));
                item["engine"] = json!(r.get("engine"));
                item["engines"] = json!(r.get("engines"));
            }
            let pictures: &[(&str, &str)] = if exa {
                &[("image", "thumbnail")]
            } else {
                &[("img_src", "img_src"), ("thumbnail", "thumbnail")]
            };
            for (from, to) in pictures {
                if let Some(v) = r.get(*from).filter(|v| v.as_str().is_some_and(|s| !s.is_empty())) {
                    item[*to] = v.clone();
                }
            }
            item
        })
        .collect();
    let extra = |name: &str| raw.get(name).filter(|_| !exa).cloned().unwrap_or_else(|| json!([]));
    Some(json!({"results": results, "answers": extra("answers"), "suggestions": extra("suggestions"),
        "infoboxes": extra("infoboxes")}))
}

/// A billed search: what `/v1/search` answers, for the core's own use too.
pub async fn search(gateway: Arc<Gateway>, user: User, query: HashMap<String, String>) -> Result<Value> {
    let request = parse(&query)?;
    let name = if request.exa { "exa" } else { "tara" };
    let model = format!("{name}-search");
    let table = gateway.table();
    if !table.routes_for(&model, "search").iter().any(|r| gateway.provider_for(r).is_some()) {
        return Err(Error(StatusCode::SERVICE_UNAVAILABLE, format!("Search provider {name} is not set up")));
    }
    let cost = table.price(&model).and_then(|p| p.request_units).ok_or_else(call::unpriced)?;
    let mut meter = call::open(gateway, &user, &model, cost).await?;
    detached(async move {
        let replies = meter
            .call(&table, "search", TIMEOUT, |client, _, provider| {
                let url = format!("{}/search", provider.base.trim_end_matches('/'));
                let call = if request.exa {
                    client.post(url).header("x-api-key", &provider.key).json(&request.body)
                } else {
                    client.get(url).query(&request.params).header("x-api-key", &provider.key)
                };
                Ok(vec![call.header("accept", "application/json")])
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let shaped = replies
            .first()
            .and_then(call::Reply::json)
            .and_then(|raw| shape(&raw, request.exa, request.limit));
        let Some(mut payload) = shaped else {
            let error = Error(StatusCode::BAD_GATEWAY, "Search gave no usable answer. You were not charged.".into());
            return Err(meter.refund(error).await);
        };
        payload["provider"] = json!(name);
        payload["id"] = json!(meter.id());
        payload["query"] = json!(request.query);
        let charged = meter.charge(cost, None).await;
        payload["billed"] = json!({"requests": 1, "millicredits": charged});
        Ok(payload)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn parameters_are_checked_for_each_provider() {
        let tara = parse(&of(&[("q", " rust "), ("categories", "it"), ("pageno", "2"), ("limit", "50")])).unwrap();
        assert_eq!((tara.exa, tara.query.as_str(), tara.params.len(), tara.limit), (false, "rust", 4, 50));
        let exa = parse(&of(&[("q", "rust"), ("provider", "exa"), ("categories", "news"), ("time_range", "week")])).unwrap();
        assert_eq!(exa.body["category"], "news");
        assert!(exa.body["startPublishedDate"].as_str().unwrap().ends_with("T00:00:00.000Z"));
        for wrong in [
            of(&[]),
            of(&[("q", "a"), ("nope", "1")]),
            of(&[("q", "a"), ("provider", "bing")]),
            of(&[("q", "a"), ("limit", "51")]),
            of(&[("q", "a"), ("provider", "exa"), ("limit", "11")]),
            of(&[("q", "a"), ("provider", "exa"), ("language", "en")]),
            of(&[("q", "a"), ("time_range", "decade")]),
        ] {
            assert!(parse(&wrong).is_err(), "{wrong:?}");
        }
    }

    #[test]
    fn only_the_useful_fields_are_passed_on() {
        let raw = json!({"results": [{"title": "T", "url": "u", "content": "c", "parsed_url": "x", "thumbnail": ""}], "timings": 1});
        let shaped = shape(&raw, false, 10).unwrap();
        assert!(shaped.get("timings").is_none() && shaped["results"][0].get("parsed_url").is_none());
        assert!(shaped["results"][0].get("thumbnail").is_none());
        let exa = shape(&json!({"results": [{"highlights": ["a", "b"], "image": "i"}]}), true, 10).unwrap();
        assert_eq!((&exa["results"][0]["content"], &exa["results"][0]["thumbnail"]), (&json!("a … b"), &json!("i")));
    }
}
