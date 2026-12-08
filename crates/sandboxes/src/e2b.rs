//! The calls to E2B: its API makes and stops machines, and `envd` inside each one runs commands and holds files.
use std::time::Duration;

use base64::Engine;
use bytes::Bytes;
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Config, MAX_FILE};

pub const ENVD_PORT: u16 = 49983;
/// Cap on stdout and stderr returned from one command, each.
const MAX_OUTPUT: usize = 1 << 20;

pub(crate) struct Machine {
    pub id: String,
    pub domain: String,
}

pub(crate) fn refused(status: Option<u16>) -> Error {
    tracing::warn!(?status, "sandbox provider call failed");
    Error(
        StatusCode::BAD_GATEWAY,
        "The sandbox provider did not accept the request. Try again shortly.".into(),
    )
}

pub(crate) async fn create(client: &reqwest::Client, config: &Config, key: &str, template: &str, id: Uuid, seconds: i64) -> Result<Machine> {
    let response = client
        .post(format!("{}/v2/sandboxes", config.api_url))
        .header("X-API-Key", key)
        // `secure`: the control port asks for a token, which matters because preview addresses name the machine.
        // `allowPublicTraffic`: without it every other port asks for a token too, and a preview opens for nobody.
        .json(&json!({"templateID": template, "timeout": seconds, "secure": true, "network": {"allowPublicTraffic": true}, "metadata": {"tara_sandbox": id}}))
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|_| refused(None))?;
    if !response.status().is_success() {
        return Err(refused(Some(response.status().as_u16())));
    }
    let body: Value = response.json().await.map_err(|_| refused(None))?;
    let Some(machine) = body["sandboxID"].as_str() else {
        return Err(refused(None));
    };
    Ok(Machine {
        id: machine.to_owned(),
        domain: body["domain"].as_str().filter(|domain| !domain.is_empty()).unwrap_or(&config.domain).to_owned(),
    })
}

/// Sleeps a machine with its memory, so programs carry on where they were when it wakes.
pub(crate) async fn pause(client: &reqwest::Client, config: &Config, key: &str, machine: &str) -> Result<()> {
    let response = client
        .post(format!("{}/sandboxes/{machine}/pause", config.api_url))
        .header("X-API-Key", key)
        .timeout(Duration::from_secs(120))
        .send()
        .await
        .map_err(|_| refused(None))?;
    // 409: already paused.
    match response.status().as_u16() {
        200..=299 | 409 => Ok(()),
        status => Err(refused(Some(status))),
    }
}

/// Wakes a paused machine for `seconds` (`/connect`, which replaced `/resume`).
pub(crate) async fn resume(client: &reqwest::Client, config: &Config, key: &str, machine: &str, seconds: i64) -> Result<Machine> {
    let response = client
        .post(format!("{}/v2/sandboxes/{machine}/connect", config.api_url))
        .header("X-API-Key", key)
        .json(&json!({"timeout": seconds}))
        .timeout(Duration::from_secs(120))
        .send()
        .await
        .map_err(|_| refused(None))?;
    if response.status().as_u16() == 404 {
        return Err(Error(StatusCode::GONE, "The paused machine is gone at the provider".into()));
    }
    if !response.status().is_success() {
        return Err(refused(Some(response.status().as_u16())));
    }
    let body: Value = response.json().await.unwrap_or_default();
    Ok(Machine {
        id: body["sandboxID"].as_str().unwrap_or(machine).to_owned(),
        domain: body["domain"].as_str().filter(|domain| !domain.is_empty()).unwrap_or(&config.domain).to_owned(),
    })
}

/// Best effort: the provider also stops it at its timeout.
pub(crate) async fn kill(client: &reqwest::Client, config: &Config, machine: &str) {
    let Some(key) = config.api_key.as_deref() else { return };
    let sent = client
        .delete(format!("{}/sandboxes/{machine}", config.api_url))
        .header("X-API-Key", key)
        .timeout(Duration::from_secs(15))
        .send()
        .await;
    match sent {
        Ok(response) if response.status().is_success() || response.status().as_u16() == 404 => {}
        Ok(response) => tracing::warn!(status = response.status().as_u16(), "sandbox kill failed"),
        Err(_) => tracing::warn!("sandbox kill failed"),
    }
}

/// A way into one running machine.
pub(crate) struct Envd<'a> {
    client: &'a reqwest::Client,
    url: &'a str,
    machine: String,
    token: String,
}

pub(crate) async fn connect<'a>(client: &'a reqwest::Client, config: &'a Config, key: &str, machine: String) -> Result<Envd<'a>> {
    let response = client
        .get(format!("{}/sandboxes/{machine}", config.api_url))
        .header("X-API-Key", key)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| refused(None))?;
    if response.status().as_u16() == 404 {
        return Err(Error(StatusCode::CONFLICT, "This sandbox is no longer running".into()));
    }
    if !response.status().is_success() {
        return Err(refused(Some(response.status().as_u16())));
    }
    let body: Value = response.json().await.map_err(|_| refused(None))?;
    let token = body["envdAccessToken"].as_str().unwrap_or_default().to_owned();
    Ok(Envd {
        client,
        url: &config.envd_url,
        machine,
        token,
    })
}

impl Envd<'_> {
    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.client
            .request(method, format!("{}{path}", self.url))
            .header("E2b-Sandbox-Id", &self.machine)
            .header("E2b-Sandbox-Port", ENVD_PORT.to_string())
            .header("X-Access-Token", &self.token)
    }

    pub async fn run(&self, command: &str, cwd: Option<&str>, seconds: u64) -> Result<Output> {
        let mut process = json!({"cmd": "/bin/bash", "args": ["-lc", command]});
        if let Some(cwd) = cwd.filter(|cwd| !cwd.is_empty()) {
            process["cwd"] = json!(cwd);
        }
        let started = std::time::Instant::now();
        let response = self
            .request(reqwest::Method::POST, "/process.Process/Start")
            .header("Content-Type", "application/connect+json")
            .header("Connect-Protocol-Version", "1")
            .header("Connect-Timeout-Ms", (seconds * 1000).to_string())
            .body(frame(&json!({"process": process, "stdin": false})))
            .timeout(Duration::from_secs(seconds + 5))
            .send()
            .await
            .map_err(|_| refused(None))?;
        if !response.status().is_success() {
            return Err(refused(Some(response.status().as_u16())));
        }
        let mut raw = Vec::new();
        let mut stream = response.bytes_stream();
        let mut cut = false;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| bad("The command did not finish in time"))?;
            if raw.len() + chunk.len() > 4 * MAX_OUTPUT {
                cut = true;
                break;
            }
            raw.extend_from_slice(&chunk);
        }
        let mut output = collect(&frames(&raw));
        output.truncated |= cut;
        if output.exit_code.is_none()
            && let Some(why) = output.error.take()
        {
            return Err(bad(&format!("The command did not finish: {why}")));
        }
        output.duration_ms = started.elapsed().as_millis() as u64;
        Ok(output)
    }

    pub async fn read(&self, path: &str) -> Result<Bytes> {
        self.read_up_to(path, MAX_FILE).await
    }

    pub async fn read_up_to(&self, path: &str, most: usize) -> Result<Bytes> {
        let response = self
            .request(reqwest::Method::GET, "/files")
            .query(&[("path", path)])
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|_| refused(None))?;
        match response.status().as_u16() {
            200 => {}
            404 => return Err(Error(StatusCode::NOT_FOUND, "File not found".into())),
            400 => return Err(bad("That path is a folder")),
            status => return Err(refused(Some(status))),
        }
        let mut body = Vec::new();
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| refused(None))?;
            if body.len() + chunk.len() > most {
                return Err(bad(&format!("File is larger than {} MB", most >> 20)));
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body.into())
    }

    pub async fn write(&self, path: &str, body: Bytes) -> Result<String> {
        let response = self
            .request(reqwest::Method::POST, "/files")
            .query(&[("path", path)])
            .header("Content-Type", "application/octet-stream")
            .body(body)
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|_| refused(None))?;
        if !response.status().is_success() {
            return Err(refused(Some(response.status().as_u16())));
        }
        let written: Value = response.json().await.unwrap_or_default();
        Ok(written[0]["path"].as_str().unwrap_or(path).to_owned())
    }
}

#[derive(Debug, Default, Serialize)]
pub struct Output {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i64>,
    pub truncated: bool,
    pub duration_ms: u64,
    #[serde(skip)]
    error: Option<String>,
}

/// One message of a Connect stream: a flag byte, the length, then JSON.
fn frame(payload: &Value) -> Vec<u8> {
    let body = payload.to_string().into_bytes();
    let mut out = vec![0];
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(&body);
    out
}

fn frames(mut bytes: &[u8]) -> Vec<(u8, Value)> {
    let mut out = Vec::new();
    while bytes.len() >= 5 {
        let length = u32::from_be_bytes([bytes[1], bytes[2], bytes[3], bytes[4]]) as usize;
        let Some(body) = bytes.get(5..5 + length) else { break };
        out.push((bytes[0], serde_json::from_slice(body).unwrap_or(Value::Null)));
        bytes = &bytes[5 + length..];
    }
    out
}

fn collect(frames: &[(u8, Value)]) -> Output {
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let mut output = Output::default();
    for (flags, value) in frames {
        // The closing frame carries the stream's own error, not the program's.
        if flags & 2 != 0 {
            output.error = value["error"]["message"].as_str().map(str::to_owned);
            continue;
        }
        let event = &value["event"];
        for (field, buffer) in [("stdout", &mut out), ("stderr", &mut err)] {
            if let Some(data) = event["data"][field]
                .as_str()
                .and_then(|text| base64::engine::general_purpose::STANDARD.decode(text).ok())
            {
                let room = MAX_OUTPUT.saturating_sub(buffer.len());
                output.truncated |= data.len() > room;
                buffer.extend_from_slice(&data[..data.len().min(room)]);
            }
        }
        if let Some(end) = event.get("end") {
            // A zero exit code is left out of the JSON.
            output.exit_code = end["exitCode"].as_i64().or(Some(0));
        }
    }
    output.stdout = String::from_utf8_lossy(&out).into_owned();
    output.stderr = String::from_utf8_lossy(&err).into_owned();
    output
}

/// What a terminal says to the screen.
#[derive(Debug, PartialEq)]
pub enum Term {
    Pid(u32),
    Data(Vec<u8>),
    Exit(i64),
    Error(String),
}

/// Reads a Connect stream that arrives in pieces: a message may be split across chunks.
#[derive(Default)]
pub(crate) struct Framer(Vec<u8>);

impl Framer {
    pub fn push(&mut self, chunk: &[u8]) -> Vec<Term> {
        self.0.extend_from_slice(chunk);
        let mut out = Vec::new();
        let mut used = 0;
        while self.0.len() - used >= 5 {
            let at = &self.0[used..];
            let length = u32::from_be_bytes([at[1], at[2], at[3], at[4]]) as usize;
            let Some(body) = at.get(5..5 + length) else { break };
            let value: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
            if at[0] & 2 != 0 {
                if let Some(message) = value["error"]["message"].as_str() {
                    out.push(Term::Error(message.to_owned()));
                }
            } else {
                let event = &value["event"];
                if let Some(pid) = event["start"]["pid"].as_u64() {
                    out.push(Term::Pid(pid as u32));
                }
                if let Some(data) = event["data"]["pty"]
                    .as_str()
                    .and_then(|text| base64::engine::general_purpose::STANDARD.decode(text).ok())
                {
                    out.push(Term::Data(data));
                }
                if let Some(end) = event.get("end") {
                    out.push(Term::Exit(end["exitCode"].as_i64().unwrap_or(0)));
                }
            }
            used += 5 + length;
        }
        self.0.drain(..used);
        out
    }
}

impl Envd<'_> {
    /// Starts a login shell with a terminal, or joins the one with this pid. The stream stays open until it ends.
    pub async fn terminal(&self, pid: Option<u32>, cols: u16, rows: u16, cwd: &str) -> Result<reqwest::Response> {
        let (path, body) = match pid {
            Some(pid) => ("/process.Process/Connect", json!({"process": {"pid": pid}})),
            None => (
                "/process.Process/Start",
                json!({
                    "process": {"cmd": "/bin/bash", "args": ["-lc", "cd /home/user/project 2>/dev/null; exec bash -l"], "cwd": cwd, "envs": {"TERM": "xterm-256color", "COLORTERM": "truecolor"}},
                    "pty": {"size": {"cols": cols.clamp(2, 1000), "rows": rows.clamp(2, 1000)}},
                    "stdin": true,
                }),
            ),
        };
        let response = self
            .request(reqwest::Method::POST, path)
            .header("Content-Type", "application/connect+json")
            .header("Connect-Protocol-Version", "1")
            .header("Connect-Timeout-Ms", "3600000")
            .body(frame(&body))
            .timeout(Duration::from_secs(3600))
            .send()
            .await
            .map_err(|_| refused(None))?;
        if !response.status().is_success() {
            return Err(refused(Some(response.status().as_u16())));
        }
        Ok(response)
    }

    async fn unary(&self, path: &str, body: Value) -> Result<()> {
        let response = self
            .request(reqwest::Method::POST, path)
            .header("Content-Type", "application/json")
            .header("Connect-Protocol-Version", "1")
            .json(&body)
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(|_| refused(None))?;
        if response.status().as_u16() == 404 {
            return Err(Error(StatusCode::CONFLICT, "That terminal has ended".into()));
        }
        if !response.status().is_success() {
            return Err(refused(Some(response.status().as_u16())));
        }
        Ok(())
    }

    pub async fn type_into(&self, pid: u32, bytes: &[u8]) -> Result<()> {
        self.unary(
            "/process.Process/SendInput",
            json!({"process": {"pid": pid}, "input": {"pty": base64::engine::general_purpose::STANDARD.encode(bytes)}}),
        )
        .await
    }

    pub async fn fit(&self, pid: u32, cols: u16, rows: u16) -> Result<()> {
        self.unary(
            "/process.Process/Update",
            json!({"process": {"pid": pid}, "pty": {"size": {"cols": cols.clamp(2, 1000), "rows": rows.clamp(2, 1000)}}}),
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(value: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(value)
    }

    #[test]
    fn a_terminal_stream_split_anywhere_reads_the_same() {
        let mut raw = Vec::new();
        for event in [
            json!({"event": {"start": {"pid": 7}}}),
            json!({"event": {"data": {"pty": text(b"$ ")}}}),
            json!({"event": {"end": {"exitCode": 2}}}),
        ] {
            raw.extend(frame(&event));
        }
        let whole = Framer::default().push(&raw);
        assert_eq!(whole, vec![Term::Pid(7), Term::Data(b"$ ".to_vec()), Term::Exit(2)]);
        let mut framer = Framer::default();
        let pieces: Vec<Term> = raw.chunks(3).flat_map(|piece| framer.push(piece)).collect();
        assert_eq!(pieces, whole);
        assert_eq!(
            Framer::default().push(&frame(&json!({"event": {"end": {"exited": true}}}))),
            vec![Term::Exit(0)]
        );
    }

    #[test]
    fn reads_a_process_stream() {
        let mut raw = Vec::new();
        for event in [
            json!({"event": {"start": {"pid": 1}}}),
            json!({"event": {"data": {"stdout": text(b"hi\n")}}}),
            json!({"event": {"data": {"stderr": text(b"err\n")}}}),
            json!({"event": {"end": {"exitCode": 3}}}),
        ] {
            raw.extend(frame(&event));
        }
        let output = collect(&frames(&raw));
        assert_eq!((output.stdout.as_str(), output.stderr.as_str(), output.exit_code), ("hi\n", "err\n", Some(3)));
        assert_eq!(collect(&frames(&frame(&json!({"event": {"end": {"exited": true}}})))).exit_code, Some(0));
    }

    #[test]
    fn reports_a_stream_error_and_caps_output() {
        let mut end = frame(&json!({"error": {"message": "no such folder"}}));
        end[0] = 2;
        assert_eq!(collect(&frames(&end)).error.as_deref(), Some("no such folder"));
        let big = frame(&json!({"event": {"data": {"stdout": text(&vec![b'a'; MAX_OUTPUT + 10])}}}));
        let output = collect(&frames(&big));
        assert_eq!(output.stdout.len(), MAX_OUTPUT);
        assert!(output.truncated);
    }
}
