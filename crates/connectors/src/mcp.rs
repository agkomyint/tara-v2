//! A small MCP client over streamable HTTP: one session per call to a connector, JSON or event-stream answers.
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{Value, json};

const VERSION: &str = "2025-06-18";

pub struct Session<'a> {
    client: &'a reqwest::Client,
    url: &'a str,
    token: &'a str,
    id: Option<String>,
    next: AtomicU64,
}

impl<'a> Session<'a> {
    pub async fn open(client: &'a reqwest::Client, url: &'a str, token: &'a str) -> Result<Session<'a>, String> {
        let mut session = Session {
            client,
            url,
            token,
            id: None,
            next: AtomicU64::new(1),
        };
        let (_, id) = session
            .send(json!({"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {
                "protocolVersion": VERSION,
                "capabilities": {},
                "clientInfo": {"name": "Tara", "version": "2"},
            }}))
            .await?;
        session.id = id;
        let _ = session.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
        Ok(session)
    }

    async fn send(&self, body: Value) -> Result<(Value, Option<String>), String> {
        let mut request = self
            .client
            .post(self.url)
            .bearer_auth(self.token)
            .header("accept", "application/json, text/event-stream")
            .header("mcp-protocol-version", VERSION)
            .json(&body);
        if let Some(id) = &self.id {
            request = request.header("mcp-session-id", id);
        }
        let response = request.send().await.map_err(|e| format!("could not reach the service: {e}"))?;
        let status = response.status();
        let session = response.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()).map(str::to_owned);
        let stream = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|t| t.contains("event-stream"));
        if status == 401 || status == 403 {
            return Err("the sign-in was refused; connect it again".into());
        }
        if !status.is_success() {
            return Err(format!("the service answered {status}"));
        }
        let text = response.text().await.map_err(|e| e.to_string())?;
        if body.get("id").is_none() {
            return Ok((Value::Null, session));
        }
        let message = if stream {
            text.lines()
                .filter_map(|line| line.strip_prefix("data:"))
                .filter_map(|data| serde_json::from_str::<Value>(data.trim()).ok())
                .find(|m| m.get("id") == body.get("id"))
                .ok_or("the service sent no answer")?
        } else {
            serde_json::from_str(&text).map_err(|_| "the service sent something that is not JSON")?
        };
        if let Some(error) = message.get("error") {
            return Err(error["message"].as_str().unwrap_or("the service refused").to_owned());
        }
        Ok((message["result"].clone(), session))
    }

    async fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        Ok(self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).await?.0)
    }

    /// Every tool, following pages.
    pub async fn tools(&self) -> Result<Vec<Value>, String> {
        let mut all = Vec::new();
        let mut cursor: Option<String> = None;
        for _ in 0..20 {
            let params = match &cursor {
                Some(c) => json!({"cursor": c}),
                None => json!({}),
            };
            let page = self.request("tools/list", params).await?;
            all.extend(page["tools"].as_array().cloned().unwrap_or_default());
            cursor = page["nextCursor"].as_str().map(str::to_owned);
            if cursor.is_none() {
                break;
            }
        }
        Ok(all)
    }

    /// The tool's answer, with long text cut so a chat can hold it.
    pub async fn call(&self, tool: &str, arguments: Value) -> Result<Value, String> {
        let mut result = self.request("tools/call", json!({"name": tool, "arguments": arguments})).await?;
        if let Some(content) = result["content"].as_array_mut() {
            for piece in content {
                if let Some(text) = piece["text"].as_str().filter(|t| t.len() > 40_000) {
                    let cut: String = text.chars().take(40_000).collect();
                    piece["text"] = json!(format!("{cut}\n[cut: the answer was longer]"));
                }
            }
        }
        Ok(result)
    }
}
