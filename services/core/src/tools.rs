//! The tool registry: what can be called, and where each call goes.
//! A project joins by listing its tools in the apps file; its code stays in its own repository.

use std::{collections::BTreeMap, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const CALL_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_RESULT_BYTES: usize = 1024 * 1024;

#[derive(Clone, Serialize)]
pub struct Tool {
    /// `app.tool`, unique across apps.
    pub name: String,
    pub app: String,
    pub description: String,
    /// JSON Schema of the arguments, passed to models and clients. The tool itself must still validate them.
    pub input_schema: Value,
    /// Offered to the model in people's chats. The tool is not told who is chatting, so only tools that anyone
    /// signed in may use belong here.
    pub chat: bool,
    /// Running it twice does no harm.
    pub repeatable: bool,
    /// In chat, the person must say yes to each call.
    pub ask_first: bool,
    #[serde(skip)]
    backend: Backend,
}

#[derive(Clone)]
enum Backend {
    Echo,
    Http(String),
}

/// One entry of the apps file.
#[derive(Deserialize)]
pub struct AppManifest {
    pub app: String,
    pub tools: Vec<ToolManifest>,
}

#[derive(Deserialize)]
pub struct ToolManifest {
    pub name: String,
    pub description: String,
    #[serde(default = "any_object")]
    pub input_schema: Value,
    /// The core POSTs the arguments here as JSON and returns the JSON answer.
    pub url: String,
    #[serde(default)]
    pub chat: bool,
    #[serde(default)]
    pub repeatable: bool,
    #[serde(default)]
    pub ask_first: bool,
}

fn any_object() -> Value {
    json!({ "type": "object" })
}

#[derive(Debug)]
pub enum CallError {
    Unknown,
    Failed(&'static str),
}

/// Arguments may be private, so they only cross a network encrypted.
fn safe_url(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| match url.scheme() {
        "https" => true,
        "http" => matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")),
        _ => false,
    })
}

pub struct Registry {
    tools: BTreeMap<String, Tool>,
    http: reqwest::Client,
}

fn valid_part(part: &str) -> bool {
    !part.is_empty() && part.len() <= 64 && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
}

impl Registry {
    pub fn new(apps: Vec<AppManifest>) -> Result<Self, String> {
        let echo = Tool {
            name: "core.echo".into(),
            app: "core".into(),
            description: "Returns the arguments it was given. For checking a connection.".into(),
            input_schema: any_object(),
            chat: false,
            repeatable: true,
            ask_first: false,
            backend: Backend::Echo,
        };
        let mut tools = BTreeMap::from([(echo.name.clone(), echo)]);
        for manifest in apps {
            if manifest.app == "core" || !valid_part(&manifest.app) {
                return Err(format!("invalid app name: {}", manifest.app));
            }
            for tool in manifest.tools {
                if !valid_part(&tool.name) {
                    return Err(format!("invalid tool name: {}", tool.name));
                }
                if !safe_url(&tool.url) {
                    return Err(format!("tool {} needs an https url (http only on this machine)", tool.name));
                }
                let name = format!("{}.{}", manifest.app, tool.name);
                let entry = Tool {
                    name: name.clone(),
                    app: manifest.app.clone(),
                    description: tool.description,
                    input_schema: tool.input_schema,
                    chat: tool.chat,
                    repeatable: tool.repeatable,
                    ask_first: tool.ask_first,
                    backend: Backend::Http(tool.url),
                };
                if tools.insert(name.clone(), entry).is_some() {
                    return Err(format!("tool listed twice: {name}"));
                }
            }
        }
        // No redirects: a call goes only to the address in the apps file.
        let http = reqwest::Client::builder()
            .timeout(CALL_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|error| error.to_string())?;
        Ok(Self { tools, http })
    }

    pub fn list(&self) -> Vec<&Tool> {
        self.tools.values().collect()
    }

    /// `once` goes to the tool as `idempotency-key`: it is the same when a call is made again after a crash.
    pub async fn call(&self, name: &str, arguments: Value, once: Option<&str>) -> Result<Value, CallError> {
        let tool = self.tools.get(name).ok_or(CallError::Unknown)?;
        match &tool.backend {
            Backend::Echo => Ok(arguments),
            Backend::Http(url) => {
                let mut request = self.http.post(url).json(&arguments);
                if let Some(once) = once {
                    request = request.header("idempotency-key", once);
                }
                let mut response = request.send().await.map_err(|_| CallError::Failed("the tool could not be reached"))?;
                if !response.status().is_success() {
                    return Err(CallError::Failed("the tool answered with an error"));
                }
                let mut body = Vec::new();
                while let Some(chunk) = response.chunk().await.map_err(|_| CallError::Failed("the tool's answer was cut off"))? {
                    if body.len() + chunk.len() > MAX_RESULT_BYTES {
                        return Err(CallError::Failed("the tool's answer is too large"));
                    }
                    body.extend_from_slice(&chunk);
                }
                serde_json::from_slice(&body).map_err(|_| CallError::Failed("the tool did not answer with JSON"))
            }
        }
    }
}
