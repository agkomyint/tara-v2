//! Takes turns and runs them: ask the model, run what it asks for, save, repeat. What to do next is always read
//! from the saved messages, so a turn picked up after a crash carries on from its last finished step.
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use futures_util::{StreamExt, future::join_all};
use serde_json::{Value, json};
use sqlx::Row;
use tara_auth::{User, Via};
use tara_db::{Error, Result, StatusCode};
use tokio::{
    sync::{Semaphore, watch},
    task::JoinSet,
};

use crate::{
    Chat,
    store::{self, Asked, Call, Claimed, INTERRUPTED, MAX_AGENTS, MAX_ASKS, NewAsk},
};

pub const SPAWN: &str = "spawn_agent";
pub const ASK: &str = "ask_user";
const DENIED: &str = "The person did not allow this, so it was not done.";
const EXPIRED: &str = "The person did not answer in time. Nothing was done.";
const SUPERSEDED: &str = "The person sent a new message instead of answering. Nothing was done.";
const CANNOT_ASK: &str = "This needs the person's approval, which cannot be asked for here. It was not done.";
const MAX_STEPS: usize = 30;
/// Room for a whole file in one tool call: a reply cut off inside a call loses it.
const MAX_OUTPUT_TOKENS: u64 = 16_384;
const MAX_RESULT_CHARS: usize = 100_000;
const MAX_ANSWER_BYTES: usize = 2 * 1024 * 1024;
/// A model that stays busy this long after the message was sent is given up on.
const MAX_BUSY_AGE: f64 = 30.0 * 60.0;

/// Runs turns until [`Chat::shut_down`], then lets the running ones finish or hands them back.
pub async fn work(chat: Chat) {
    let slots = Arc::new(Semaphore::new(chat.limits.per_copy));
    let hand_back = watch::Sender::new(false);
    let mut stopping = chat.stopping.subscribe();
    let mut running = JoinSet::new();
    while !*stopping.borrow_and_update() {
        while running.try_join_next().is_some() {}
        let claimed = match slots.clone().try_acquire_owned() {
            Err(_) => None,
            Ok(slot) => match store::claim(&chat.db, chat.limits.per_account, chat.limits.lease).await {
                Ok(claimed) => claimed.map(|claimed| (claimed, slot)),
                Err(error) => {
                    tracing::error!(error = %error.1, "could not look for work");
                    None
                }
            },
        };
        match claimed {
            Some((claimed, slot)) => {
                let (chat, hand_back) = (chat.clone(), hand_back.subscribe());
                running.spawn(async move {
                    let _slot = slot;
                    run(chat, claimed, hand_back).await;
                });
            }
            None => tokio::select! {
                _ = chat.wake.notified() => {}
                _ = tokio::time::sleep(chat.limits.poll) => {}
                _ = stopping.changed() => {}
            },
        }
    }
    let drained = tokio::time::timeout(chat.limits.drain, async { while running.join_next().await.is_some() {} }).await;
    if drained.is_err() {
        tracing::info!(turns = running.len(), "handing unfinished turns back");
        hand_back.send_replace(true);
        while running.join_next().await.is_some() {}
    }
}

enum Outcome {
    Done,
    /// Subagents are working or the person was asked; the turn comes back when that is over.
    Waiting,
    Stopped,
    /// Another worker has the turn now.
    Lost,
    HandBack,
    Failed(String),
    /// Try again later. `busy` is a model with no room, which is not counted as a failed try.
    Retry {
        why: String,
        busy: bool,
    },
}

/// The reply's text that has been shown but not saved, kept so Stop does not throw it away.
type Shown = Arc<Mutex<String>>;

async fn run(chat: Chat, claimed: Claimed, mut hand_back: watch::Receiver<bool>) {
    let started = Instant::now();
    let shown = Shown::default();
    let outcome = if claimed.stop {
        Outcome::Stopped
    } else if claimed.given_up() {
        Outcome::Failed("This reply was interrupted too many times.".into())
    } else {
        tokio::select! {
            outcome = steps(&chat, &claimed, &shown) => outcome.unwrap_or_else(|error| Outcome::Retry { why: error.1, busy: false }),
            outcome = hold(&chat, &claimed) => outcome,
            _ = hand_back.wait_for(|stop| *stop) => Outcome::HandBack,
        }
    };
    let partial = std::mem::take(&mut *shown.lock().expect("never poisoned"));
    let (name, ended) = match &outcome {
        Outcome::Done => ("done", claimed.finish(&chat.db, "done", None, "").await),
        Outcome::Stopped => ("stopped", claimed.finish(&chat.db, "stopped", None, &partial).await),
        Outcome::Failed(why) => ("failed", claimed.finish(&chat.db, "failed", Some(why), "").await),
        Outcome::Retry { busy, .. } => {
            let seconds = if *busy { 5 } else { 2u64.pow(claimed.attempts.clamp(0, 4) as u32 + 1) };
            ("retry", claimed.put_back(&chat.db, Duration::from_secs(seconds), !busy).await.map(|()| false))
        }
        Outcome::HandBack => ("handed back", claimed.put_back(&chat.db, Duration::ZERO, false).await.map(|()| false)),
        Outcome::Waiting => ("waiting", Ok(false)),
        Outcome::Lost => ("lost", Ok(false)),
    };
    let why = match &outcome {
        Outcome::Failed(why) | Outcome::Retry { why, .. } => why.as_str(),
        _ => "",
    };
    tracing::info!(turn = %claimed.turn, account = %claimed.account, subagent = claimed.parent.is_some(), outcome = name, why,
        ms = started.elapsed().as_millis() as u64, "turn");
    match ended {
        Ok(true) => {
            let (status, error) = match &outcome {
                Outcome::Failed(why) => ("failed", Some(why.as_str())),
                Outcome::Stopped => ("stopped", None),
                _ => ("done", None),
            };
            chat.live.push(claimed.turn, &json!({"type": "end", "status": status, "error": error})).await;
        }
        Ok(false) => {}
        // The lease runs out and another try is made.
        Err(error) => tracing::error!(turn = %claimed.turn, error = %error.1, "could not record how a turn ended"),
    }
    chat.wake.notify_one();
}

/// Keeps the turn while it is worked on. Returns only when the work should end.
async fn hold(chat: &Chat, claimed: &Claimed) -> Outcome {
    let mut heard = Instant::now();
    loop {
        tokio::time::sleep(chat.limits.heartbeat).await;
        match claimed.beat(&chat.db, chat.limits.lease).await {
            Ok(Some(false)) => heard = Instant::now(),
            Ok(Some(true)) => return Outcome::Stopped,
            Ok(None) => return Outcome::Lost,
            // Past the lease someone else may have it, and two workers must not both call tools.
            Err(_) if heard.elapsed() >= chat.limits.lease => return Outcome::Lost,
            Err(error) => tracing::warn!(turn = %claimed.turn, error = %error.1, "heartbeat failed"),
        }
    }
}

async fn steps(chat: &Chat, claimed: &Claimed, shown: &Shown) -> Result<Outcome> {
    let account = sqlx::query("SELECT role, active FROM core.account WHERE id = $1")
        .bind(claimed.account)
        .fetch_one(&chat.db)
        .await?;
    if !account.get::<bool, _>("active") {
        return Ok(Outcome::Failed("This account is turned off.".into()));
    }
    let role: String = account.get("role");
    loop {
        let messages = claimed.messages(&chat.db).await?;
        let calls = store::unanswered(&messages);
        if !calls.is_empty() {
            if let Some(outcome) = run_tools(chat, claimed, calls).await? {
                return Ok(outcome);
            }
            continue;
        }
        if messages.last().is_some_and(|m| m["role"] == "assistant") {
            return Ok(Outcome::Done);
        }
        if messages.iter().filter(|m| m["role"] == "assistant").count() >= MAX_STEPS {
            return Ok(Outcome::Failed("The reply took too many steps.".into()));
        }
        let history = claimed.history(&chat.db).await?;
        let user = User {
            id: claimed.account,
            role: role.clone(),
            via: Via::Session,
        };
        let message = match ask(chat, claimed, user, history, shown).await {
            Ok(message) => message,
            Err(outcome) => return Ok(outcome),
        };
        if !claimed.save(&chat.db, &message).await? {
            return Ok(Outcome::Lost);
        }
        shown.lock().expect("never poisoned").clear();
        chat.live.push(claimed.turn, &json!({"type": "saved"})).await;
    }
}

fn tools_offered(chat: &Chat, claimed: &Claimed) -> Vec<Value> {
    let mut tools: Vec<Value> = chat
        .tools
        .list()
        .into_iter()
        .filter(|tool| tool.name != SPAWN && tool.name != ASK && (claimed.can_ask || !tool.ask_first))
        .map(|tool| json!({"type": "function", "function": {"name": tool.name, "description": tool.description, "parameters": tool.input_schema}}))
        .collect();
    if claimed.can_ask {
        tools.push(json!({"type": "function", "function": {
            "name": ASK,
            "description": "Ask the person a question and wait for the answer. Use it only when you cannot go on \
                            without something only they know or must decide.",
            "parameters": {"type": "object", "properties": {
                "question": {"type": "string"},
                "options": {"type": "array", "items": {"type": "string"}, "maxItems": 4, "description": "Suggested answers. They may write their own."},
            }, "required": ["question"]},
        }}));
    }
    // Subagents do not start their own.
    if claimed.parent.is_none() {
        tools.push(json!({"type": "function", "function": {
            "name": SPAWN,
            "description": "Give a separate task to a helper that works on its own and reports back. Call it several \
                            times in one reply to work on several tasks at once. The helper sees only the task, so \
                            include everything it needs.",
            "parameters": {"type": "object", "properties": {"task": {"type": "string"}}, "required": ["task"]},
        }}));
    }
    tools
}

fn provider_failed(error: Error, age: f64) -> Outcome {
    let Error(status, why) = error;
    if status == StatusCode::TOO_MANY_REQUESTS && age < MAX_BUSY_AGE {
        Outcome::Retry { why, busy: true }
    } else if status.is_server_error() {
        Outcome::Retry { why, busy: false }
    } else {
        Outcome::Failed(why)
    }
}

/// One model call. The charge and the request log are the gateway's, the same as for any other caller.
async fn ask(chat: &Chat, claimed: &Claimed, user: User, history: Vec<Value>, shown: &Shown) -> std::result::Result<Value, Outcome> {
    let mut body = json!({"model": claimed.model, "stream": true, "max_tokens": MAX_OUTPUT_TOKENS, "messages": history});
    let tools = tools_offered(chat, claimed);
    if !tools.is_empty() {
        body["tools"] = json!(tools);
    }
    shown.lock().expect("never poisoned").clear();
    // Watchers drop the text of a try that did not finish.
    chat.live.push(claimed.turn, &json!({"type": "step"})).await;
    let response = tara_gateway::chat(chat.gateway.clone(), user, body)
        .await
        .map_err(|error| provider_failed(error, claimed.age))?;

    let broke = || Outcome::Retry {
        why: "The reply was cut off.".into(),
        busy: false,
    };
    let mut stream = response.into_body().into_data_stream();
    let mut pending = Vec::<u8>::new();
    let mut text = String::new();
    let mut calls = BTreeMap::<u64, (String, String)>::new();
    let (mut finished, mut size) = (false, 0usize);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| broke())?;
        size += chunk.len();
        if size > MAX_ANSWER_BYTES * 8 {
            return Err(Outcome::Failed("The reply was too long.".into()));
        }
        pending.extend_from_slice(&chunk);
        let mut new_text = String::new();
        while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = pending.drain(..=end).collect();
            let line = String::from_utf8_lossy(&line);
            let Some(payload) = line.trim_end().strip_prefix("data:").map(str::trim) else {
                continue;
            };
            if payload == "[DONE]" {
                finished = true;
                continue;
            }
            let Ok(event) = serde_json::from_str::<Value>(payload) else { continue };
            if event.get("error").is_some_and(|e| !e.is_null()) {
                return Err(broke());
            }
            if let Some(piece) = event.pointer("/choices/0/delta/content").and_then(Value::as_str) {
                new_text.push_str(piece);
            }
            for call in event.pointer("/choices/0/delta/tool_calls").and_then(Value::as_array).into_iter().flatten() {
                let entry = calls.entry(call["index"].as_u64().unwrap_or(0)).or_default();
                if let Some(name) = call.pointer("/function/name").and_then(Value::as_str)
                    && entry.0.is_empty()
                {
                    entry.0 = name.to_owned();
                }
                entry.1.push_str(call.pointer("/function/arguments").and_then(Value::as_str).unwrap_or(""));
            }
            if event.pointer("/choices/0/finish_reason").is_some_and(Value::is_string) {
                finished = true;
            }
        }
        if !new_text.is_empty() {
            text.push_str(&new_text);
            shown.lock().expect("never poisoned").push_str(&new_text);
            chat.live.push(claimed.turn, &json!({"type": "text", "text": new_text})).await;
        }
    }
    if !finished {
        return Err(broke());
    }
    let mut message = json!({"role": "assistant", "content": text});
    if !calls.is_empty() {
        // Our own ids: providers reuse theirs from one step to the next.
        let calls: Vec<Value> = calls
            .into_values()
            .map(|(name, arguments)| {
                json!({"id": format!("call_{}", uuid::Uuid::new_v4().simple()), "type": "function",
                    "function": {"name": name, "arguments": if arguments.is_empty() { "{}".into() } else { arguments }}})
            })
            .collect();
        message["tool_calls"] = json!(calls);
    }
    Ok(message)
}

/// Answers the calls of one reply: tools side by side, then subagents, then what needs the person. `Some` ends
/// this run of the turn.
async fn run_tools(chat: &Chat, claimed: &Claimed, calls: Vec<Call>) -> Result<Option<Outcome>> {
    let (agents, rest): (Vec<Call>, Vec<Call>) = calls.into_iter().partition(|call| call.name == SPAWN && claimed.parent.is_none());
    // A model may call what it was not offered, so what needs the person is decided here, from the tool itself.
    let listed = chat.tools.list();
    let (personal, tools): (Vec<Call>, Vec<Call>) = rest
        .into_iter()
        .partition(|call| (call.name == ASK && claimed.can_ask) || listed.iter().any(|tool| tool.name == call.name && tool.ask_first));
    for result in join_all(tools.iter().map(|call| run_tool(chat, claimed, call))).await {
        if !result? {
            return Ok(Some(Outcome::Lost));
        }
    }
    let mut new = Vec::new();
    for call in &agents {
        if let Some((ok, content)) = claimed.agent_result(&chat.db, &call.id).await? {
            if !answer(chat, claimed, call, ok, &content).await? {
                return Ok(Some(Outcome::Lost));
            }
            continue;
        }
        let task = serde_json::from_str::<Value>(&call.arguments)
            .ok()
            .and_then(|a| a["task"].as_str().map(|t| t.trim().to_owned()));
        match task.filter(|task| !task.is_empty()) {
            Some(task) => new.push((call.id.clone(), task)),
            None => {
                if !answer(chat, claimed, call, false, "A helper needs a task.").await? {
                    return Ok(Some(Outcome::Lost));
                }
            }
        }
    }
    if new.is_empty() {
        return ask_person(chat, claimed, personal).await;
    }
    let Some(refused) = claimed.spawn(&chat.db, &new).await? else {
        // Stopped or taken over; the next heartbeat would say the same.
        let stopped = claimed.beat(&chat.db, chat.limits.lease).await? == Some(true);
        return Ok(Some(if stopped { Outcome::Stopped } else { Outcome::Lost }));
    };
    if refused.len() == new.len() {
        let message = format!("No more helpers: one reply may start {MAX_AGENTS}.");
        for call in agents.iter().filter(|call| refused.contains(&call.id)) {
            if !answer(chat, claimed, call, false, &message).await? {
                return Ok(Some(Outcome::Lost));
            }
        }
        return Ok(None);
    }
    chat.live.push(claimed.turn, &json!({"type": "agents"})).await;
    Ok(Some(Outcome::Waiting))
}

/// What the person is shown, or why this call cannot be put to them.
fn question(call: &Call) -> std::result::Result<NewAsk, &'static str> {
    let arguments: Value = serde_json::from_str(&call.arguments).map_err(|_| "The arguments were not valid JSON.")?;
    let (kind, body) = if call.name == ASK {
        let text = arguments["question"]
            .as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .ok_or("A question needs text.")?;
        let options: Vec<&str> = arguments["options"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .take(4)
            .collect();
        ("question", json!({"question": text, "options": options}))
    } else {
        // The whole of it: nobody should say yes to what they cannot see.
        ("approval", json!({"tool": call.name, "arguments": arguments}))
    };
    Ok(NewAsk {
        call: call.id.clone(),
        kind,
        body,
    })
}

/// Puts questions and approvals to the person, or acts on what they said.
async fn ask_person(chat: &Chat, claimed: &Claimed, calls: Vec<Call>) -> Result<Option<Outcome>> {
    if calls.is_empty() {
        return Ok(None);
    }
    let mut states = Vec::with_capacity(calls.len());
    for call in calls {
        let state = claimed.asked(&chat.db, &call.id).await?;
        states.push((call, state));
    }
    // They moved on: nothing here is done, and this reply ends so the new message gets its turn.
    if states.iter().any(|(_, state)| matches!(state, Some(Asked::Open))) && claimed.superseded(&chat.db).await? {
        for (call, _) in &states {
            if !answer(chat, claimed, call, false, SUPERSEDED).await? {
                return Ok(Some(Outcome::Lost));
            }
        }
        return Ok(Some(Outcome::Stopped));
    }
    let mut room = MAX_ASKS - claimed.asks_so_far(&chat.db).await?;
    let (mut new, mut open) = (Vec::new(), false);
    for (call, state) in states {
        let saved = match state {
            Some(Asked::Open) => {
                open = true;
                true
            }
            Some(Asked::Expired) => answer(chat, claimed, &call, false, EXPIRED).await?,
            Some(Asked::Answered(reply)) if call.name == ASK => answer(chat, claimed, &call, true, reply["text"].as_str().unwrap_or("")).await?,
            Some(Asked::Answered(reply)) if reply["allow"] == true => run_tool(chat, claimed, &call).await?,
            Some(Asked::Answered(_)) => answer(chat, claimed, &call, false, DENIED).await?,
            None if !claimed.can_ask => answer(chat, claimed, &call, false, CANNOT_ASK).await?,
            None if room <= 0 => answer(chat, claimed, &call, false, "Too many questions in one reply.").await?,
            None => match question(&call) {
                Ok(ask) => {
                    tracing::info!(turn = %claimed.turn, account = %claimed.account, kind = ask.kind, tool = %call.name, "asking the person");
                    room -= 1;
                    new.push(ask);
                    true
                }
                Err(why) => answer(chat, claimed, &call, false, why).await?,
            },
        };
        if !saved {
            return Ok(Some(Outcome::Lost));
        }
    }
    if new.is_empty() && !open {
        return Ok(None);
    }
    if !claimed.ask(&chat.db, &new, chat.limits.answer_within).await? {
        let stopped = claimed.beat(&chat.db, chat.limits.lease).await? == Some(true);
        return Ok(Some(if stopped { Outcome::Stopped } else { Outcome::Lost }));
    }
    chat.live.push(claimed.turn, &json!({"type": "asks"})).await;
    Ok(Some(Outcome::Waiting))
}

/// Saves the answer to a call that has no run of its own record.
async fn answer(chat: &Chat, claimed: &Claimed, call: &Call, ok: bool, content: &str) -> Result<bool> {
    if claimed.start_tool(&chat.db, &call.id, &call.name).await?.is_none() {
        return Ok(false);
    }
    let content: String = content.chars().take(MAX_RESULT_CHARS).collect();
    let saved = claimed.finish_tool(&chat.db, &call.id, ok, &content).await?;
    chat.live
        .push(
            claimed.turn,
            &json!({"type": "tool", "name": call.name, "status": if ok { "done" } else { "failed" }}),
        )
        .await;
    Ok(saved)
}

/// False when the turn is no longer this worker's.
async fn run_tool(chat: &Chat, claimed: &Claimed, call: &Call) -> Result<bool> {
    // Written down before it runs, so a later try knows it may already have happened.
    let Some(first) = claimed.start_tool(&chat.db, &call.id, &call.name).await? else {
        return Ok(false);
    };
    let spec = chat.tools.list().into_iter().find(|tool| tool.name == call.name);
    let started = Instant::now();
    let mut show = None;
    let (ok, content) = match (spec, serde_json::from_str::<Value>(&call.arguments)) {
        (None, _) => (false, "There is no such tool.".to_owned()),
        (Some(spec), _) if !first && !spec.repeatable => (false, INTERRUPTED.to_owned()),
        (_, Err(_)) => (false, "The arguments were not valid JSON.".to_owned()),
        (_, Ok(arguments)) => {
            chat.live
                .push(claimed.turn, &json!({"type": "tool", "name": call.name, "status": "started"}))
                .await;
            match chat
                .tools
                .call(claimed.account, &call.name, arguments.clone(), &format!("{}:{}", claimed.turn, call.id))
                .await
            {
                Ok(result) => {
                    show = chat.tools.show(&call.name, &arguments, &result);
                    (true, result.to_string())
                }
                Err(why) => (false, why),
            }
        }
    };
    tracing::info!(turn = %claimed.turn, account = %claimed.account, tool = %call.name, ok, ms = started.elapsed().as_millis() as u64, "tool");
    let content: String = content.chars().take(MAX_RESULT_CHARS).collect();
    let saved = claimed.finish_tool(&chat.db, &call.id, ok, &content).await?;
    let mut event = json!({"type": "tool", "name": call.name, "status": if ok { "done" } else { "failed" }});
    if let Some(show) = show {
        event["show"] = show;
    }
    chat.live.push(claimed.turn, &event).await;
    Ok(saved)
}
