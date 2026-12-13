//! The loop: ask the model; if it wants tools, run them here and show it the results; repeat until it answers.
//! Bounded by steps and tokens so one question cannot spend unbounded credit.

use crate::chat::Chat;
use serde_json::{json, Value};

/// What the model may use. `specs` are OpenAI-style function definitions.
pub trait ToolHost {
    fn specs(&self) -> Vec<Value>;
    /// Runs a tool. An `Err` is shown to the model as the result, so it can correct itself.
    fn call(&mut self, name: &str, args: &Value) -> Result<String, String>;
}

#[derive(Debug, Default)]
pub struct Outcome {
    pub reply: String,
    /// Every tool call made, in order: (name, arguments, result or error). For showing the work.
    pub trace: Vec<(String, Value, String)>,
    pub tokens: u64,
    pub stopped_early: Option<String>,
}

pub const MAX_STEPS: usize = 10;
pub const MAX_TOKENS: u64 = 60_000;

/// Runs one question to an answer. `history` carries earlier turns (user and assistant text); it is extended.
pub fn run(chat: &dyn Chat, host: &mut dyn ToolHost, system: &str, history: &mut Vec<Value>, question: &str) -> Result<Outcome, String> {
    history.push(json!({"role": "user", "content": question}));
    let tools = host.specs();
    let mut out = Outcome::default();
    for _ in 0..MAX_STEPS {
        if out.tokens > MAX_TOKENS {
            out.stopped_early = Some(format!("Stopped after {} tokens to protect your credit.", out.tokens));
            break;
        }
        let mut messages = vec![json!({"role": "system", "content": system})];
        messages.extend(history.iter().cloned());
        let reply = chat.complete(&messages, &tools)?;
        out.tokens += reply.tokens;
        if reply.tool_calls.is_empty() {
            out.reply = reply.content.clone();
            history.push(json!({"role": "assistant", "content": reply.content}));
            return Ok(out);
        }
        history.push(json!({
            "role": "assistant",
            "content": reply.content,
            "tool_calls": reply.tool_calls.iter().map(|c| json!({"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.args.to_string()}})).collect::<Vec<_>>(),
        }));
        for c in &reply.tool_calls {
            let result = host.call(&c.name, &c.args).unwrap_or_else(|e| format!("error: {e}"));
            out.trace.push((c.name.clone(), c.args.clone(), result.clone()));
            history.push(json!({"role": "tool", "tool_call_id": c.id, "content": result}));
        }
    }
    if out.stopped_early.is_none() {
        out.stopped_early = Some(format!("Stopped after {MAX_STEPS} steps without a final answer."));
    }
    out.reply = "I ran out of steps before I could finish. Ask me to continue, or narrow the question.".into();
    history.push(json!({"role": "assistant", "content": out.reply}));
    Ok(out)
}

pub const SYSTEM: &str = "You are a research assistant inside Taralab, a simulation workbench. The person has a universe \
written as a Luau script with rules, sliders (controls) and measurements. Help them understand it, choose control values, \
and design experiments.\n\
Rules: (1) Never claim what a change does without trying it: use `run` or `compare`. Runs are deterministic for a seed, so \
the same seed is a fair comparison. (2) Change one thing at a time. (3) Quote the actual numbers you measured. \
(4) You cannot edit the script: use `propose_edit` and the person decides. (5) Use `note` to log a finding worth keeping \
(what changed, the seed, the result). (6) Be brief. If a result is surprising or the universe has warnings, say so plainly.";
