//! `config/routes.json` (from akmrouter): which provider serves which model, and what a token costs.
use std::{collections::HashMap, time::Duration};

use serde::Deserialize;

use crate::{bedrock, request::rate_micros};

#[derive(Clone, Debug, Deserialize)]
pub struct Route {
    pub alias: String,
    pub provider: String,
    pub upstream_model: String,
    /// Lower is tried first.
    #[serde(default)]
    pub priority: i32,
    #[serde(default = "enabled")]
    pub enabled: bool,
    /// `chat` (default), `embedding`, `rerank` or `image`. Only chat is served so far.
    #[serde(default = "chat")]
    pub kind: String,
}

fn enabled() -> bool {
    true
}

fn chat() -> String {
    "chat".into()
}

/// USD per million tokens, as decimal strings so no price passes through a float.
#[derive(Clone, Debug, Deserialize)]
pub struct Price {
    pub input_usd_per_million: Option<String>,
    pub output_usd_per_million: Option<String>,
}

impl Price {
    /// Rates in millionths of a dollar per million tokens. `None` when the model is not priced per token.
    pub fn rates(&self) -> Option<(i64, i64)> {
        Some((
            rate_micros(self.input_usd_per_million.as_deref()?)?,
            rate_micros(self.output_usd_per_million.as_deref()?)?,
        ))
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ProviderSpec {
    #[serde(default)]
    base_url: String,
    /// `openai` (default) or `bedrock`.
    #[serde(default)]
    api: String,
    /// A provider that cold-starts gets longer to send its first byte.
    first_byte_timeout_secs: Option<u64>,
    /// A scale-to-zero provider that times out is waking up, not unwell.
    #[serde(default)]
    serverless: bool,
}

#[derive(Debug, Deserialize)]
pub struct RoutingConfig {
    pub routes: Vec<Route>,
    #[serde(default)]
    pub prices: HashMap<String, Price>,
    #[serde(default)]
    disabled_providers: Vec<String>,
    #[serde(default)]
    pub providers: HashMap<String, ProviderSpec>,
}

pub fn parse_routing(text: &str) -> Result<RoutingConfig, String> {
    let mut config: RoutingConfig = serde_json::from_str(text).map_err(|e| format!("Invalid routing configuration: {e}"))?;
    for route in &config.routes {
        if [&route.alias, &route.provider, &route.upstream_model]
            .iter()
            .any(|v| v.trim().is_empty() || v.len() > 200)
        {
            return Err("A route needs an alias, a provider and an upstream model".into());
        }
    }
    for (alias, price) in &config.prices {
        let half = price.input_usd_per_million.is_some() != price.output_usd_per_million.is_some();
        if half || (price.input_usd_per_million.is_some() && price.rates().is_none()) {
            return Err(format!("Invalid price for `{alias}`"));
        }
    }
    for route in &mut config.routes {
        route.enabled &= !config.disabled_providers.contains(&route.provider);
    }
    config
        .routes
        .sort_by(|a, b| (&a.alias, a.priority, &a.provider).cmp(&(&b.alias, b.priority, &b.provider)));
    Ok(config)
}

#[derive(Clone)]
pub struct Provider {
    pub base: String,
    pub key: String,
    /// Bedrock speaks Converse, not the OpenAI format, so requests are translated.
    pub native: bool,
    pub first_byte_timeout: Option<Duration>,
    pub serverless: bool,
}

/// `list` is `PROVIDERS` (comma separated ids; unset means every provider with a base URL). Each takes
/// `<ID>_BASE_URL` (optional override) and `<ID>_API_KEY` from `env`.
pub fn build_providers(
    specs: &HashMap<String, ProviderSpec>,
    list: Option<&str>,
    env: impl Fn(&str) -> Option<String>,
) -> Result<HashMap<String, Provider>, String> {
    let ids: Vec<String> = match list {
        Some(list) => list.split(',').map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect(),
        None => specs.keys().cloned().collect(),
    };
    let mut providers = HashMap::new();
    for id in ids {
        let prefix = id.to_uppercase();
        let spec = specs.get(&id).cloned().unwrap_or_default();
        let base = env(&format!("{prefix}_BASE_URL")).filter(|v| !v.is_empty()).unwrap_or(spec.base_url);
        if base.is_empty() {
            // One provider that is not set up must not stop the others.
            if list.is_some() {
                tracing::warn!("provider `{id}` is skipped: set {prefix}_BASE_URL");
            }
            continue;
        }
        let url = reqwest::Url::parse(&base).map_err(|_| format!("Invalid URL for provider `{id}`"))?;
        if !["http", "https"].contains(&url.scheme()) || !url.username().is_empty() || url.password().is_some() {
            return Err(format!("Invalid URL for provider `{id}`"));
        }
        let native = match spec.api.as_str() {
            "" | "openai" => id == bedrock::PROVIDER,
            "bedrock" => true,
            other => return Err(format!("Unknown api `{other}` for provider `{id}`")),
        };
        providers.insert(
            id,
            Provider {
                base,
                key: env(&format!("{prefix}_API_KEY")).unwrap_or_default(),
                native,
                first_byte_timeout: spec.first_byte_timeout_secs.map(Duration::from_secs),
                serverless: spec.serverless,
            },
        );
    }
    Ok(providers)
}

/// Who made a model, from its upstream id. It names the creator, never the provider that serves it.
pub fn maker(upstream_model: &str) -> &'static str {
    let org = upstream_model.split_once('/').map(|(org, _)| org);
    let mut parts = upstream_model.split('.');
    let mut first = parts.next().unwrap_or_default();
    if matches!(first, "global" | "us" | "eu" | "apac" | "jp" | "au") {
        first = parts.next().unwrap_or_default();
    }
    match org.unwrap_or(first) {
        "amazon" => "Amazon",
        "anthropic" => "Anthropic",
        "deepseek" => "DeepSeek",
        "google" => "Google",
        "meta" => "Meta",
        "minimax" | "minimaxai" => "MiniMax",
        "mistral" | "mistralai" => "Mistral AI",
        "moonshotai" => "Moonshot AI",
        "nvidia" => "NVIDIA",
        "openai" => "OpenAI",
        "qwen" => "Qwen",
        "zai" | "z-ai" => "Z.ai",
        _ => "Tara",
    }
}
