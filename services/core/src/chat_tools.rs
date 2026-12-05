//! The tools a chat's model sees: the registry's, and Tara's own artifact, sandbox, Space and server tools, which work
//! for the person whose chat it is. Models do not take a dot in a name, so `app.tool` is offered as `app__tool`.
use std::sync::Arc;

use serde_json::Value;
use sqlx::PgPool;
use tara_chat::{ToolFuture, ToolSpec, Tools};

use uuid::Uuid;

use crate::{App, observe::Outcome};

pub struct ChatTools {
    pub app: Arc<App>,
    pub db: PgPool,
    pub sandboxes: tara_sandboxes::Sandboxes,
    pub spaces: tara_spaces::Spaces,
    pub servers: tara_cloud::Servers,
    pub people: tara_people::People,
    pub messages: tara_messages::Messages,
    pub calendar: tara_calendar::Calendar,
    pub reviews: tara_reviews::Reviews,
}

impl ChatTools {
    /// None while no server can be bought or changed.
    fn server_specs(&self) -> Vec<tara_cloud::Spec> {
        if self.servers.available() { self.servers.specs() } else { Vec::new() }
    }
}

fn offered(name: &str) -> String {
    name.replacen('.', "__", 1)
}

impl Tools for ChatTools {
    fn show(&self, name: &str, arguments: &Value, result: &Value) -> Option<Value> {
        crate::apps::show(name, arguments, result).map(|show| serde_json::json!(show))
    }

    fn list(&self) -> Vec<ToolSpec> {
        let own = tara_artifacts::specs().into_iter().map(|tool| ToolSpec {
            name: tool.name.into(),
            description: tool.description.into(),
            input_schema: tool.input_schema,
            // Reads change nothing and writes remember their call, so any of them may run again.
            repeatable: true,
            ask_first: false,
        });
        self.app
            .registry
            .list()
            .into_iter()
            .filter(|tool| tool.chat && offered(&tool.name).len() <= 64)
            .map(|tool| ToolSpec {
                name: offered(&tool.name),
                description: tool.description.clone(),
                input_schema: tool.input_schema.clone(),
                repeatable: tool.repeatable,
                ask_first: tool.ask_first,
            })
            .chain(own)
            .chain(self.sandboxes.specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description,
                input_schema: tool.input_schema,
                repeatable: tool.repeatable,
                ask_first: tool.ask_first,
            }))
            .chain(self.spaces.specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description.into(),
                input_schema: tool.input_schema,
                repeatable: true,
                ask_first: tool.ask_first,
            }))
            .chain(self.server_specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description.into(),
                input_schema: tool.input_schema,
                repeatable: tool.repeatable,
                ask_first: tool.ask_first,
            }))
            // These set a value, or remember the call that sent something, so any of them may run again.
            .chain(self.people.specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description.into(),
                input_schema: tool.input_schema,
                repeatable: true,
                ask_first: tool.ask_first,
            }))
            .chain(self.messages.specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description.into(),
                input_schema: tool.input_schema,
                repeatable: true,
                ask_first: tool.ask_first,
            }))
            .chain(self.calendar.specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description.into(),
                input_schema: tool.input_schema,
                repeatable: true,
                ask_first: tool.ask_first,
            }))
            .chain(self.reviews.specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description.into(),
                input_schema: tool.input_schema,
                repeatable: true,
                ask_first: tool.ask_first,
            }))
            .collect()
    }

    fn call<'a>(&'a self, account: Uuid, name: &'a str, arguments: Value, once: &'a str) -> ToolFuture<'a> {
        Box::pin(async move {
            let started = std::time::Instant::now();
            // Admins see that a tool ran and how it went, never what went in or came out.
            let record = |tool: &str, ok: bool| {
                let outcome = if ok { Outcome::Ok } else { Outcome::Failed };
                self.app.observer.call(once, tool, outcome, started.elapsed());
            };
            if tara_artifacts::specs().iter().any(|tool| tool.name == name) {
                let result = tara_artifacts::call(&self.db, account, name, arguments, once).await;
                record(name, result.is_ok());
                return result;
            }
            if self.sandboxes.specs().iter().any(|tool| tool.name == name) {
                let result = self.sandboxes.call(account, name, arguments, once).await;
                record(name, result.is_ok());
                return result;
            }
            if self.spaces.specs().iter().any(|tool| tool.name == name) {
                let result = self.spaces.call(account, name, arguments, once).await;
                record(name, result.is_ok());
                return result;
            }
            if self.server_specs().iter().any(|tool| tool.name == name) {
                let result = self.servers.run(account, name, arguments, once).await.map_err(|error| error.1);
                record(name, result.is_ok());
                return result;
            }
            if self.people.specs().iter().any(|tool| tool.name == name) {
                let result = self.people.run(account, name, arguments).await.map_err(|error| error.1);
                record(name, result.is_ok());
                return result;
            }
            if self.messages.specs().iter().any(|tool| tool.name == name) {
                let result = self.messages.run(account, name, arguments, once).await.map_err(|error| error.1);
                record(name, result.is_ok());
                return result;
            }
            if self.calendar.specs().iter().any(|tool| tool.name == name) {
                let result = self.calendar.run(account, name, arguments, once).await.map_err(|error| error.1);
                record(name, result.is_ok());
                return result;
            }
            if self.reviews.specs().iter().any(|tool| tool.name == name) {
                let result = self.reviews.run(account, name, arguments, once).await.map_err(|error| error.1);
                record(name, result.is_ok());
                return result;
            }
            let tool = self.app.registry.list().into_iter().find(|tool| tool.chat && offered(&tool.name) == name);
            let Some(tool) = tool else { return Err("There is no such tool.".into()) };
            let result = self.app.registry.call(&tool.name, arguments, Some(once)).await;
            record(&tool.name, result.is_ok());
            result.map_err(|error| match error {
                crate::tools::CallError::Unknown => "There is no such tool.".into(),
                crate::tools::CallError::Failed(why) => why.into(),
            })
        })
    }
}
