//! AI help for research: reads a universe, tries changes headlessly, and explains what it found.
//!
//! The model runs on Tara's core (billed there); the tools run here, on this computer, against a copy of the
//! person's script. The AI never edits anything by itself: a change is only ever a *proposal* the person accepts.
//!
//! `chat` talks to the core, `agent` is the loop (model asks for a tool, we run it, repeat), `lab` is the tool set.

pub mod agent;
pub mod chat;
pub mod diff;
pub mod lab;

pub use agent::{run, Outcome, ToolHost};
pub use chat::{Chat, ChatClient, Reply, ToolCall};
pub use lab::{Lab, Proposal};
