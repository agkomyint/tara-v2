//! Orbit's contract with its apps. An app lists its actions once: a name, what goes in, and whether the person says
//! yes first. Tara calls them as tools (`chat_tools`); the CLI and other programs call them here. An action opens
//! no window: it answers with its result and, after a change, with what a screen should show.
//!
//! The list holds only short summaries, so it stays small as apps grow; one app's actions are asked for by name.
//! An app joins with a line in `APPS`, a kind in `Kind`, and its specs and its run in `Apps`.
use std::{sync::Arc, time::Instant};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tara_auth::Auth;
use tara_calendar::Calendar;
use tara_cloud::Servers;
use tara_db::{Error, Result, StatusCode, bad};
use tara_messages::Messages;
use tara_people::People;
use tara_realtime::Realtime;
use tara_reviews::Reviews;
use tara_spaces::Spaces;
use uuid::Uuid;

use crate::{App, MAX_BODY_BYTES, observe::Outcome};

/// Sent with `yes` by a caller who has the person's yes for an action that needs it.
const CONFIRM: &str = "tara-confirm";
const MAX_KEY_CHARS: usize = 100;

/// What search looks through and a list shows.
#[derive(Serialize)]
struct Manifest {
    app: &'static str,
    name: &'static str,
    description: &'static str,
    keywords: &'static [&'static str],
}

const APPS: &[Manifest] = &[
    Manifest {
        app: "spaces",
        name: "Spaces",
        description: "Places to hold things and share them",
        keywords: &["share", "files", "page", "folder", "publish", "invite", "upload"],
    },
    Manifest {
        app: "servers",
        name: "Servers",
        description: "Rent Linux servers that stay on",
        keywords: &["server", "vps", "hosting", "deploy", "docker", "ssh", "lightsail", "cloud"],
    },
    Manifest {
        app: "people",
        name: "People",
        description: "Your profile and the members you can find",
        keywords: &["profile", "handle", "find", "member", "block"],
    },
    Manifest {
        app: "messages",
        name: "Messages",
        description: "Write to other members",
        keywords: &["message", "inbox", "chat", "send", "reply", "dm"],
    },
    Manifest {
        app: "calendar",
        name: "Calendar",
        description: "Events, invitations and your tasks",
        keywords: &["calendar", "event", "meeting", "invite", "schedule", "task", "todo", "planner"],
    },
    Manifest {
        app: "reviews",
        name: "Reviews",
        description: "What members think of hotels, food, products and more",
        keywords: &["review", "rating", "stars", "hotel", "food", "product", "recommend"],
    },
];

#[derive(Clone, Copy)]
enum Kind {
    Spaces,
    Servers,
    People,
    Messages,
    Calendar,
    Reviews,
}

/// One action of any app.
struct Action {
    /// The tool's name in a chat.
    tool: &'static str,
    action: &'static str,
    description: String,
    input_schema: Value,
    ask_first: bool,
}

/// Every word typed must be somewhere in the app's name, description or keywords.
fn search(query: &str) -> Vec<&'static Manifest> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    APPS.iter()
        .filter(|app| {
            let text = format!("{} {} {} {}", app.app, app.name, app.description, app.keywords.join(" ")).to_lowercase();
            words.iter().all(|word| text.contains(word.as_str()))
        })
        .collect()
}

/// What a screen opens: an Orbit app, and the thing in it. A program without a screen can ignore it.
#[derive(Debug, PartialEq, Serialize)]
pub struct Show {
    pub app: &'static str,
    pub id: String,
}

/// Only changes show something; reading and listing leave the screen alone. An app with no screen yet shows nothing.
pub fn show(tool: &str, arguments: &Value, result: &Value) -> Option<Show> {
    let (app, id) = match tool {
        "create_space" => ("spaces", result["space"]["slug"].as_str()),
        "update_space" | "set_space_access" => ("spaces", result["slug"].as_str()),
        "write_space_page" => ("spaces", arguments["space"].as_str()),
        "send_message" | "reply_message" => ("messages", result["threadId"].as_str()),
        // A declined conversation is gone, so there is nothing to open.
        "update_conversation" if arguments["action"] != "decline" => ("messages", result["threadId"].as_str()),
        "create_event" | "update_event" | "answer_event" => ("calendar", result["eventId"].as_str()),
        "add_task" | "update_task" => ("calendar", result["taskId"].as_str()),
        // Many tasks at once: the calendar itself is what to look at.
        "schedule_tasks" => ("calendar", Some("")),
        // A taken-down or hidden review has no page to look at: the list of one's own does.
        "post_review" => ("reviews", result["item"].as_str()),
        "update_review" if result["status"] == "live" => ("reviews", result["item"].as_str()),
        "update_review" => ("reviews", Some("")),
        _ => return None,
    };
    Some(Show { app, id: id?.into() })
}

#[derive(Clone)]
struct Apps {
    app: Arc<App>,
    auth: Auth,
    services: Services,
}

/// What does the work of each app.
#[derive(Clone)]
pub struct Services {
    pub spaces: Spaces,
    pub servers: Servers,
    pub people: People,
    pub messages: Messages,
    pub calendar: Calendar,
    pub reviews: Reviews,
    /// Where screens learn that something changed. Not an app: it has no actions.
    pub live: Realtime,
}

/// Signed-in people only, as for Spaces: API keys are refused until the rules have settled.
pub fn router(app: Arc<App>, auth: Auth, services: Services) -> Router {
    Router::new()
        .route("/v1/apps", get(list))
        .route("/v1/apps/{app}", get(describe))
        .route("/v1/apps/{app}/{action}", post(run))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(Apps { app, auth, services })
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
}

async fn list(State(apps): State<Apps>, headers: HeaderMap, Query(query): Query<Search>) -> Result<Json<Value>> {
    apps.auth.session(&headers).await?;
    Ok(Json(json!({"apps": search(&query.q)})))
}

/// Each crate has its own `Spec` with these fields.
macro_rules! actions {
    ($specs:expr) => {
        $specs
            .into_iter()
            .map(|spec| Action {
                tool: spec.name,
                action: spec.action,
                description: spec.description.into(),
                input_schema: spec.input_schema,
                ask_first: spec.ask_first,
            })
            .collect()
    };
}

impl Apps {
    /// The app with this id and its actions.
    fn actions(&self, app: &str) -> Result<(Kind, Vec<Action>)> {
        let services = &self.services;
        Ok(match app {
            "spaces" => (Kind::Spaces, actions!(services.spaces.specs())),
            // Listed even when no server can be bought: a person can still see what they have.
            "servers" => (Kind::Servers, actions!(services.servers.specs())),
            "people" => (Kind::People, actions!(services.people.specs())),
            "messages" => (Kind::Messages, actions!(services.messages.specs())),
            "calendar" => (Kind::Calendar, actions!(services.calendar.specs())),
            "reviews" => (Kind::Reviews, actions!(services.reviews.specs())),
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such app".into())),
        })
    }
}

async fn describe(State(apps): State<Apps>, headers: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    apps.auth.session(&headers).await?;
    let actions: Vec<Value> = apps
        .actions(&id)?
        .1
        .into_iter()
        .map(|spec| json!({"name": spec.action, "description": spec.description, "input_schema": spec.input_schema, "ask_first": spec.ask_first}))
        .collect();
    let manifest = APPS
        .iter()
        .find(|app| app.app == id)
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such app".into()))?;
    let mut answer = json!(manifest);
    answer["actions"] = json!(actions);
    Ok(Json(answer))
}

async fn run(State(apps): State<Apps>, Path((app, action)): Path<(String, String)>, headers: HeaderMap, Json(arguments): Json<Value>) -> Result<Json<Value>> {
    let user = apps.auth.session(&headers).await?;
    let (kind, actions) = apps.actions(&app)?;
    let spec = actions
        .into_iter()
        .find(|spec| spec.action == action)
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such action".into()))?;
    if !arguments.is_object() {
        return Err(bad("Arguments must be a JSON object"));
    }
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    // Not a lock: the caller already holds the person's sign-in. It stops a change being made without meaning to.
    if spec.ask_first && header(CONFIRM) != Some("yes") {
        return Err(Error(StatusCode::PRECONDITION_REQUIRED, "This needs the person's yes first".into()));
    }
    // The same key on a second try makes nothing twice.
    let once = match header("idempotency-key") {
        Some(key) if key.is_empty() || key.chars().count() > MAX_KEY_CHARS => return Err(bad("That idempotency key is too long or empty")),
        Some(key) => format!("app:{}:{key}", user.id),
        None => format!("app:{}", Uuid::new_v4()),
    };
    let _slot = apps
        .app
        .slots
        .try_acquire()
        .map_err(|_| Error(StatusCode::TOO_MANY_REQUESTS, "Busy, try again shortly".into()))?;
    let started = Instant::now();
    let result = match kind {
        Kind::Spaces => apps.services.spaces.run(user.id, spec.tool, arguments.clone(), &once).await,
        Kind::Servers => apps.services.servers.run(user.id, spec.tool, arguments.clone(), &once).await,
        Kind::People => apps.services.people.run(user.id, spec.tool, arguments.clone()).await,
        Kind::Messages => apps.services.messages.run(user.id, spec.tool, arguments.clone(), &once).await,
        Kind::Calendar => apps.services.calendar.run(user.id, spec.tool, arguments.clone(), &once).await,
        Kind::Reviews => apps.services.reviews.run(user.id, spec.tool, arguments.clone(), &once).await,
    };
    // As in chat: that it ran and how it went, never what went in or came out.
    let outcome = if result.is_ok() { Outcome::Ok } else { Outcome::Failed };
    apps.app.observer.call(&once, spec.tool, outcome, started.elapsed());
    let result = result?;
    let mut answer = json!({"result": result});
    if let Some(show) = show(spec.tool, &arguments, &answer["result"]) {
        answer["show"] = json!(show);
    }
    Ok(Json(answer))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_needs_every_word() {
        let found = |query: &str| search(query).iter().map(|app| app.app).collect::<Vec<_>>();
        assert_eq!(found(""), ["spaces", "servers", "people", "messages", "calendar", "reviews"]);
        assert_eq!(found("inbox"), ["messages"]);
        assert_eq!(found("vps"), ["servers"]);
        assert_eq!(found("SHARE files"), ["spaces"]);
        assert!(found("share rockets").is_empty());
    }

    #[test]
    fn only_changes_show_something() {
        let space = |id: &str| Some(Show { app: "spaces", id: id.into() });
        assert_eq!(
            show("create_space", &json!({"name": "Wall"}), &json!({"space": {"slug": "wall"}})),
            space("wall")
        );
        assert_eq!(show("update_space", &json!({"space": "wall"}), &json!({"slug": "wall"})), space("wall"));
        assert_eq!(show("set_space_access", &json!({"space": "wall"}), &json!({"slug": "wall"})), space("wall"));
        assert_eq!(show("write_space_page", &json!({"space": "wall"}), &json!({"fileId": "x"})), space("wall"));
        assert_eq!(show("read_space", &json!({"space": "wall"}), &json!({"slug": "wall"})), None);
        assert_eq!(show("list_spaces", &json!({}), &json!({"spaces": []})), None);
        let thread = Some(Show {
            app: "messages",
            id: "t1".into(),
        });
        assert_eq!(show("send_message", &json!({}), &json!({"threadId": "t1"})), thread);
        assert_eq!(show("reply_message", &json!({}), &json!({"threadId": "t1"})), thread);
        assert_eq!(show("update_conversation", &json!({"action": "accept"}), &json!({"threadId": "t1"})), thread);
        assert_eq!(show("update_conversation", &json!({"action": "decline"}), &json!({"threadId": "t1"})), None);
        assert_eq!(show("read_messages", &json!({}), &json!({"threadId": "t1"})), None);
        let calendar = |id: &str| {
            Some(Show {
                app: "calendar",
                id: id.into(),
            })
        };
        assert_eq!(show("create_event", &json!({}), &json!({"eventId": "e1"})), calendar("e1"));
        assert_eq!(show("add_task", &json!({}), &json!({"taskId": "k1"})), calendar("k1"));
        assert_eq!(show("schedule_tasks", &json!({}), &json!({"scheduled": 2})), calendar(""));
        assert_eq!(show("plan_day", &json!({}), &json!({"saved": false})), None);
        let reviews = |id: &str| Some(Show { app: "reviews", id: id.into() });
        assert_eq!(show("post_review", &json!({}), &json!({"item": "food-x"})), reviews("food-x"));
        assert_eq!(
            show("update_review", &json!({}), &json!({"item": "food-x", "status": "live"})),
            reviews("food-x")
        );
        assert_eq!(show("update_review", &json!({}), &json!({"item": "food-x", "status": "archived"})), reviews(""));
        assert_eq!(show("report_review", &json!({}), &json!({"reported": true})), None);
        assert_eq!(show("create_artifact", &json!({}), &json!({})), None);
    }
}
