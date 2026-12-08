//! Orbit v2: personal cloud OS registry. Desks follow the account, tiles can be
//! native apps, saved connector instances or saved workflows. No secrets here.
#![forbid(unsafe_code)]

use axum::{Json, Router, extract::{Path, State}, http::HeaderMap, routing::{get, post}};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Result, bad};
use uuid::Uuid;

#[derive(Clone)]
pub struct Orbit {
    pub db: PgPool,
    pub auth: tara_auth::Auth,
}

impl Orbit {
    pub fn new(db: PgPool, auth: tara_auth::Auth) -> Self {
        Self { db, auth }
    }
}

/// Static natives shipped with Tara. Connectors/workflows append at runtime in `manifest()`.
const NATIVES: &[(&str, &str, &str, &str)] = &[
    ("notes", "Notes", "Jot things down, and read reports from Tara", "everyday"),
    ("calendar", "Calendar", "Events, invitations and tasks", "everyday"),
    ("artifacts", "Artifacts", "Small apps Tara makes for you", "everyday"),
    ("messages", "Messages", "Write to other members", "people"),
    ("spaces", "Spaces", "Places to hold things and share them", "people"),
    ("models", "Models", "Playground: try models, prices and usage", "tara"),
];

pub fn router(orbit: Orbit) -> Router {
    Router::new()
        .route("/v1/orbits", get(manifest))
        .route("/gateway/v1/orbits", get(manifest))
        .route("/v1/orbits/desks", get(list_desks).post(save_desk))
        .route("/gateway/v1/orbits/desks", get(list_desks).post(save_desk))
        .route("/v1/orbits/items", get(list_items).post(save_item))
        .route("/gateway/v1/orbits/items", get(list_items).post(save_item))
        .route("/v1/orbits/workflows", get(list_workflows).post(save_workflow))
        .route("/gateway/v1/orbits/workflows", get(list_workflows).post(save_workflow))
        .route("/v1/orbits/workflows/{id}/run", post(run_workflow))
        .route("/gateway/v1/orbits/workflows/{id}/run", post(run_workflow))
        .with_state(orbit)
}

async fn manifest(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_caller(&headers).await?;
    let items = sqlx::query(
        "SELECT id, kind, provider, config FROM core.orbit_item WHERE account_id = $1 AND revoked_at IS NULL",
    )
    .bind(user.id)
    .fetch_all(&o.db)
    .await?;
    let mut apps: Vec<Value> = NATIVES
        .iter()
        .map(|(id, name, note, group)| json!({"id": id, "name": name, "note": note, "group": group, "kind": "native"}))
        .collect();
    for row in items {
        let id: Uuid = row.get("id");
        let kind: String = row.get("kind");
        let provider: Option<String> = row.get("provider");
        let config: Value = row.get("config");
        let name = config.get("name").and_then(Value::as_str).unwrap_or("Saved");
        apps.push(json!({"id": id.to_string(), "name": name, "note": provider.clone().unwrap_or(kind.clone()), "group": "more", "kind": kind, "provider": provider}));
    }
    Ok(Json(json!({"apps": apps})))
}

#[derive(Serialize)]
struct Desk {
    name: String,
    view: Value,
}

async fn list_desks(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some("orbits.desks.read")).await?;
    // Empty scopes = full, so second call covers compat. Scoped keys need orbits.desks.read.
    let _ = user;
    let rows = sqlx::query("SELECT name, view FROM core.orbit_desk WHERE account_id = $1 ORDER BY updated_at DESC")
        .bind(user.id)
        .fetch_all(&o.db)
        .await?;
    let desks: Vec<Desk> = rows
        .iter()
        .map(|r| Desk { name: r.get("name"), view: r.get("view") })
        .collect();
    Ok(Json(json!({"desks": desks})))
}

#[derive(Deserialize)]
struct SaveDesk {
    name: String,
    view: Value,
}

async fn save_desk(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<SaveDesk>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some("orbits.desks.write")).await?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(bad("Give the desk a name of 1 to 60 characters"));
    }
    sqlx::query(
        "INSERT INTO core.orbit_desk (id, account_id, name, view) VALUES ($1, $2, $3, $4)
         ON CONFLICT (account_id, name) DO UPDATE SET view = EXCLUDED.view, updated_at = now()",
    )
    .bind(Uuid::new_v4())
    .bind(user.id)
    .bind(name)
    .bind(&input.view)
    .execute(&o.db)
    .await?;
    Ok(Json(json!({"ok": true})))
}

async fn list_items(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_caller(&headers).await?;
    let rows = sqlx::query("SELECT id, kind, provider, config, scopes FROM core.orbit_item WHERE account_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC")
        .bind(user.id)
        .fetch_all(&o.db)
        .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get("id");
            json!({"id": id.to_string(), "kind": r.get::<String, _>("kind"), "provider": r.get::<Option<String>, _>("provider"), "config": r.get::<Value, _>("config"), "scopes": r.get::<Option<Vec<String>>, _>("scopes").unwrap_or_default()})
        })
        .collect();
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct SaveItem {
    kind: String,
    provider: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    config: Value,
    #[serde(default)]
    scopes: Vec<String>,
}

async fn save_item(State(o): State<Orbit>, headers: HeaderMap, Json(mut input): Json<SaveItem>) -> Result<Json<Value>> {
    let user = o.auth.control_caller(&headers).await?;
    if input.kind != "connector" && input.kind != "workflow" && input.kind != "native" {
        return Err(bad("kind is connector, workflow or native"));
    }
    if input.kind == "connector" && input.provider.as_deref().unwrap_or("").is_empty() {
        return Err(bad("provider is required for connector tiles"));
    }
    if input.config.is_null() {
        input.config = json!({});
    }
    if let Some(name) = input.name {
        let name = name.trim();
        if !name.is_empty()
        && let Some(obj) = input.config.as_object_mut() {
            obj.insert("name".into(), json!(name));
        }
    }
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.orbit_item (id, account_id, kind, provider, connection_ref, config, scopes) VALUES ($1,$2,$3,$4,$5,$6,$7)")
        .bind(id)
        .bind(user.id)
        .bind(&input.kind)
        .bind(&input.provider)
        .bind(Option::<String>::None)
        .bind(&input.config)
        .bind(&input.scopes)
        .execute(&o.db)
        .await?;
    Ok(Json(json!({"id": id.to_string()})))
}

async fn list_workflows(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_caller(&headers).await?;
    let rows = sqlx::query("SELECT id, name, steps FROM core.orbit_workflow WHERE account_id = $1 ORDER BY updated_at DESC")
        .bind(user.id)
        .fetch_all(&o.db)
        .await?;
    let workflows: Vec<Value> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get("id");
            json!({"id": id.to_string(), "name": r.get::<String, _>("name"), "steps": r.get::<Value, _>("steps")})
        })
        .collect();
    Ok(Json(json!({"workflows": workflows})))
}

#[derive(Deserialize)]
struct SaveWorkflow {
    name: String,
    steps: Value,
}

async fn save_workflow(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<SaveWorkflow>) -> Result<Json<Value>> {
    let user = o.auth.control_caller(&headers).await?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(bad("Give the workflow a name of 1 to 60 characters"));
    }
    if !input.steps.is_array() || input.steps.as_array().map(|s| s.len() > 50).unwrap_or(true) {
        return Err(bad("steps is an array of at most 50 {tool, args}"));
    }
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.orbit_workflow (id, account_id, name, steps) VALUES ($1,$2,$3,$4)
         ON CONFLICT (account_id, name) DO UPDATE SET steps = EXCLUDED.steps, updated_at = now()",
    )
    .bind(id)
    .bind(user.id)
    .bind(name)
    .bind(&input.steps)
    .execute(&o.db)
    .await?;
    Ok(Json(json!({"ok": true})))
}

/// v1 fast: validate + echo. Execution reuses the chat worker next (same 30-step, ask, billing).
async fn run_workflow(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some("orbits.workflows.run")).await?;
    let row = sqlx::query("SELECT name, steps FROM core.orbit_workflow WHERE id = $1 AND account_id = $2")
        .bind(id)
        .bind(user.id)
        .fetch_optional(&o.db)
        .await?
        .ok_or_else(|| tara_db::Error(tara_db::StatusCode::NOT_FOUND, "No such workflow".into()))?;
    let name: String = row.get("name");
    let steps: Value = row.get("steps");
    Ok(Json(json!({"ok": true, "name": name, "queued": steps.as_array().map(|s| s.len()).unwrap_or(0), "note": "v1 validates; execution via chat worker lands next"})))
}
