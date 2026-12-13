//! ARGUS: a member uploads pictures to a project, a model reads each one through Tara Gateway (billed to them), what
//! it saw is kept as observations, and a defect sure enough raises an alert that a person approves or dismisses.
//!
//! **It has its own database** (`ARGUS_DATABASE_URL`), with its own migrations in the `argus` schema
//! (`tara-core migrate` applies them when the URL is set). Nothing here reads or writes Tara's `core.*`; `account` is a
//! Tara account id. Picture bytes are in the files bucket at `argus/{account}/{upload}`. Someone else's project,
//! picture or alert is a 404.
#![forbid(unsafe_code)]

mod routes;
pub mod rules;
mod tools;
mod worker;

use std::sync::Arc;

use bytes::Bytes;
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::{Error, Result, StatusCode, bad};
use tara_spaces::Storage;
use uuid::Uuid;

pub use routes::router;
pub use tools::Spec;

/// What reads pictures unless `ARGUS_MODEL` names another chat model that takes images.
pub const DEFAULT_MODEL: &str = "muse-spark-1.3";

#[derive(Clone)]
pub struct Argus {
    db: Option<PgPool>,
    storage: Storage,
    gateway: Arc<tara_gateway::Gateway>,
    auth: Option<tara_auth::Auth>,
    model: String,
}

/// Applies ARGUS's own migrations to its own database. Run by `tara-core migrate`, never at startup.
pub async fn migrate(db: &PgPool) -> std::result::Result<(), sqlx::migrate::MigrateError> {
    let mut tx = db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(714702903185)").execute(&mut *tx).await?;
    sqlx::query("CREATE SCHEMA IF NOT EXISTS argus").execute(&mut *tx).await?;
    // The history lives in `argus` too.
    sqlx::query("SET LOCAL search_path TO argus").execute(&mut *tx).await?;
    let mut migrator = sqlx::migrate!("./migrations");
    migrator.set_locking(false);
    migrator.run(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

fn missing(what: &str) -> Error {
    Error(StatusCode::NOT_FOUND, format!("There is no such {what}"))
}

/// Where an upload's bytes are kept.
fn key(account: Uuid, upload: Uuid) -> String {
    format!("argus/{account}/{upload}")
}

const TIME: &str = "'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Upload {
    pub id: Uuid,
    pub project: Uuid,
    pub name: String,
    pub content_type: String,
    pub size: i64,
    pub status: String,
}

impl Argus {
    /// `db` is `None` when no `ARGUS_DATABASE_URL` is set: the app is listed, and every call says it is off.
    pub fn new(db: Option<PgPool>, storage: Storage, gateway: Arc<tara_gateway::Gateway>, model: Option<String>) -> Self {
        Self {
            db,
            storage,
            gateway,
            auth: None,
            model: model.unwrap_or_else(|| DEFAULT_MODEL.into()),
        }
    }

    /// The routes need to know who is calling.
    pub fn with_auth(mut self, auth: tara_auth::Auth) -> Self {
        self.auth = Some(auth);
        self
    }

    fn db(&self) -> Result<&PgPool> {
        self.db
            .as_ref()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "ARGUS is off here: set ARGUS_DATABASE_URL".into()))
    }

    pub async fn projects(&self, account: Uuid, archived: bool) -> Result<Value> {
        let rows: Vec<Value> = sqlx::query_scalar(&format!(
            "SELECT jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description, 'alertAt', p.alert_at,
                'archived', p.archived, 'updatedAt', to_char(p.updated_at AT TIME ZONE 'UTC', {TIME}),
                'pictures', (SELECT count(*) FROM argus.upload u WHERE u.project = p.id),
                'pendingAlerts', (SELECT count(*) FROM argus.alert a WHERE a.project = p.id AND a.status = 'pending'))
             FROM argus.project p WHERE p.account = $1 AND p.archived = $2 ORDER BY p.updated_at DESC LIMIT 200"
        ))
        .bind(account)
        .bind(archived)
        .fetch_all(self.db()?)
        .await?;
        Ok(json!({"projects": rows}))
    }

    pub async fn create(&self, account: Uuid, input: rules::NewProject, once: &str) -> Result<Uuid> {
        let input = input.checked()?;
        let db = self.db()?;
        let open: i64 = sqlx::query_scalar("SELECT count(*) FROM argus.project WHERE account = $1 AND NOT archived")
            .bind(account)
            .fetch_one(db)
            .await?;
        if open >= rules::MAX_PROJECTS {
            return Err(bad(&format!("You have {open} projects; archive one first")));
        }
        // The same request id gives the project made the first time.
        let made: Option<Uuid> = sqlx::query_scalar("SELECT id FROM argus.project WHERE account = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(db)
            .await?;
        if let Some(id) = made {
            return Ok(id);
        }
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO argus.project (id, account, name, description, alert_at, once) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (account, once) DO NOTHING",
        )
        .bind(id)
        .bind(account)
        .bind(&input.name)
        .bind(&input.description)
        .bind(input.alert_at)
        .bind(once)
        .execute(db)
        .await?;
        Ok(id)
    }

    async fn owned(&self, account: Uuid, project: Uuid) -> Result<bool> {
        let archived: Option<bool> = sqlx::query_scalar("SELECT archived FROM argus.project WHERE id = $1 AND account = $2")
            .bind(project)
            .bind(account)
            .fetch_optional(self.db()?)
            .await?;
        archived.ok_or_else(|| missing("project"))
    }

    /// One project with its latest pictures, what was seen and its alerts.
    pub async fn project(&self, account: Uuid, project: Uuid) -> Result<Value> {
        let db = self.db()?;
        let head: Option<Value> = sqlx::query_scalar(&format!(
            "SELECT jsonb_build_object('id', id, 'name', name, 'description', description, 'alertAt', alert_at,
                'archived', archived, 'updatedAt', to_char(updated_at AT TIME ZONE 'UTC', {TIME}))
             FROM argus.project WHERE id = $1 AND account = $2"
        ))
        .bind(project)
        .bind(account)
        .fetch_optional(db)
        .await?;
        let mut head = head.ok_or_else(|| missing("project"))?;
        let pictures: Vec<Value> = sqlx::query_scalar(&format!(
            "SELECT jsonb_build_object('id', u.id, 'name', u.name, 'size', u.size, 'status', u.status, 'summary', u.summary,
                'error', u.error, 'createdAt', to_char(u.created_at AT TIME ZONE 'UTC', {TIME}),
                'observations', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'label', o.label, 'kind', o.kind,
                    'confidence', o.confidence, 'description', o.description) ORDER BY o.confidence DESC)
                    FROM argus.observation o WHERE o.upload = u.id), '[]'::jsonb))
             FROM argus.upload u WHERE u.project = $1 ORDER BY u.created_at DESC LIMIT 100"
        ))
        .bind(project)
        .fetch_all(db)
        .await?;
        head["pictures"] = json!(pictures);
        head["alerts"] = self.alerts_where(account, Some(project), None).await?;
        Ok(head)
    }

    /// What ARGUS did for a project, newest first: model calls and code steps with their time, tokens and result.
    pub async fn trace(&self, account: Uuid, project: Uuid) -> Result<Value> {
        self.owned(account, project).await?;
        let rows: Vec<Value> = sqlx::query_scalar(&format!(
            "SELECT jsonb_build_object('id', t.id, 'upload', t.upload, 'subject', u.name, 'kind', t.kind, 'name', t.name, 'model', t.model,
                'ok', t.ok, 'ms', t.ms, 'tokensIn', t.tokens_in, 'tokensOut', t.tokens_out, 'wrote', t.wrote, 'error', t.error,
                'at', to_char(t.at AT TIME ZONE 'UTC', {TIME}), 'atMs', (extract(epoch FROM t.at) * 1000)::bigint)
             FROM argus.trace t LEFT JOIN argus.upload u ON u.id = t.upload
             WHERE t.project = $1 AND t.account = $2 ORDER BY t.at DESC LIMIT 500"
        ))
        .bind(project)
        .bind(account)
        .fetch_all(self.db()?)
        .await?;
        Ok(json!({"steps": rows}))
    }

    async fn alerts_where(&self, account: Uuid, project: Option<Uuid>, status: Option<&str>) -> Result<Value> {
        let rows: Vec<Value> = sqlx::query_scalar(&format!(
            "SELECT jsonb_build_object('id', a.id, 'project', a.project, 'projectName', p.name, 'upload', a.upload,
                'title', a.title, 'severity', a.severity, 'status', a.status, 'note', a.note,
                'confidence', o.confidence, 'description', o.description,
                'createdAt', to_char(a.created_at AT TIME ZONE 'UTC', {TIME}))
             FROM argus.alert a JOIN argus.project p ON p.id = a.project JOIN argus.observation o ON o.id = a.observation
             WHERE a.account = $1 AND ($2::uuid IS NULL OR a.project = $2) AND ($3::text IS NULL OR a.status = $3)
             ORDER BY a.status = 'pending' DESC, a.created_at DESC LIMIT 200"
        ))
        .bind(account)
        .bind(project)
        .bind(status)
        .fetch_all(self.db()?)
        .await?;
        Ok(json!(rows))
    }

    pub async fn alerts(&self, account: Uuid, project: Option<Uuid>, status: Option<String>) -> Result<Value> {
        if let Some(status) = &status {
            rules::alert_status(status, true)?;
        }
        if let Some(project) = project {
            self.owned(account, project).await?;
        }
        Ok(json!({"alerts": self.alerts_where(account, project, status.as_deref()).await?}))
    }

    pub async fn review(&self, account: Uuid, alert: Uuid, status: &str, note: &str) -> Result<Value> {
        rules::alert_status(status, false)?;
        let note = rules::note(note)?;
        let project: Option<Uuid> =
            sqlx::query_scalar("UPDATE argus.alert SET status = $3, note = $4, reviewed_at = now() WHERE id = $1 AND account = $2 RETURNING project")
                .bind(alert)
                .bind(account)
                .bind(status)
                .bind(&note)
                .fetch_optional(self.db()?)
                .await?;
        let project = project.ok_or_else(|| missing("alert"))?;
        self.touch(project).await?;
        Ok(json!({"alertId": alert, "projectId": project, "status": status}))
    }

    pub async fn change(&self, account: Uuid, input: rules::ChangeProject) -> Result<Value> {
        let input = input.checked()?;
        let id: Option<Uuid> = sqlx::query_scalar(
            "UPDATE argus.project SET name = COALESCE($3, name), description = COALESCE($4, description),
                alert_at = COALESCE($5, alert_at), archived = COALESCE($6, archived), updated_at = now()
             WHERE id = $1 AND account = $2 RETURNING id",
        )
        .bind(input.project_id)
        .bind(account)
        .bind(&input.name)
        .bind(&input.description)
        .bind(input.alert_at)
        .bind(input.archived)
        .fetch_optional(self.db()?)
        .await?;
        let id = id.ok_or_else(|| missing("project"))?;
        Ok(json!({"projectId": id}))
    }

    /// A failed picture is read again.
    pub async fn retry(&self, account: Uuid, upload: Uuid) -> Result<Value> {
        let done = sqlx::query("UPDATE argus.upload SET status = 'queued', attempts = 0, error = NULL WHERE id = $1 AND account = $2 AND status = 'failed'")
            .bind(upload)
            .bind(account)
            .execute(self.db()?)
            .await?;
        if done.rows_affected() == 0 {
            return Err(missing("failed picture"));
        }
        Ok(json!({"uploadId": upload, "status": "queued"}))
    }

    async fn touch(&self, project: Uuid) -> Result<()> {
        sqlx::query("UPDATE argus.project SET updated_at = now() WHERE id = $1")
            .bind(project)
            .execute(self.db()?)
            .await?;
        Ok(())
    }

    /// Keeps a picture and queues its reading. The bytes are stored before the row, so a queued row always has them.
    pub async fn add(&self, account: Uuid, project: Uuid, name: &str, content_type: &str, body: Bytes) -> Result<Upload> {
        let name = rules::file_name(name)?;
        let content_type = rules::picture_type(content_type, &body)?;
        if body.len() > rules::MAX_PICTURE {
            return Err(bad("A picture is at most 8 MB"));
        }
        if self.owned(account, project).await? {
            return Err(bad("This project is archived"));
        }
        let db = self.db()?;
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM argus.upload WHERE account = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(db)
            .await?;
        if today >= rules::PICTURES_A_DAY {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                format!("At most {} pictures a day", rules::PICTURES_A_DAY),
            ));
        }
        let id = Uuid::new_v4();
        let size = body.len() as i64;
        self.storage.put(&key(account, id), body).await?;
        sqlx::query("INSERT INTO argus.upload (id, project, account, name, content_type, size) VALUES ($1, $2, $3, $4, $5, $6)")
            .bind(id)
            .bind(project)
            .bind(account)
            .bind(&name)
            .bind(content_type)
            .bind(size)
            .execute(db)
            .await?;
        self.touch(project).await?;
        Ok(Upload {
            id,
            project,
            name,
            content_type: content_type.into(),
            size,
            status: "queued".into(),
        })
    }

    /// A picture's bytes and type, for its owner only.
    pub async fn picture(&self, account: Uuid, upload: Uuid) -> Result<(String, Bytes)> {
        let content_type: Option<String> = sqlx::query_scalar("SELECT content_type FROM argus.upload WHERE id = $1 AND account = $2")
            .bind(upload)
            .bind(account)
            .fetch_optional(self.db()?)
            .await?;
        let content_type = content_type.ok_or_else(|| missing("picture"))?;
        Ok((content_type, self.storage.get(&key(account, upload)).await?))
    }
}
