//! The registry's tools as a chat's model sees them. Models do not take a dot in a name, so `app.tool` is
//! offered as `app__tool`.
use std::sync::Arc;

use serde_json::Value;
use tara_chat::{ToolFuture, ToolSpec, Tools};

use crate::App;

pub struct ChatTools(pub Arc<App>);

fn offered(name: &str) -> String {
    name.replacen('.', "__", 1)
}

impl Tools for ChatTools {
    fn list(&self) -> Vec<ToolSpec> {
        self.0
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
            .collect()
    }

    fn call<'a>(&'a self, name: &'a str, arguments: Value, once: &'a str) -> ToolFuture<'a> {
        Box::pin(async move {
            let tool = self.0.registry.list().into_iter().find(|tool| tool.chat && offered(&tool.name) == name);
            let Some(tool) = tool else { return Err("There is no such tool.".into()) };
            let started = std::time::Instant::now();
            let result = self.0.registry.call(&tool.name, arguments, Some(once)).await;
            let outcome = if result.is_ok() {
                crate::observe::Outcome::Ok
            } else {
                crate::observe::Outcome::Failed
            };
            self.0.observer.call(once, &tool.name, outcome, started.elapsed());
            result.map_err(|error| match error {
                crate::tools::CallError::Unknown => "There is no such tool.".into(),
                crate::tools::CallError::Failed(why) => why.into(),
            })
        })
    }
}
