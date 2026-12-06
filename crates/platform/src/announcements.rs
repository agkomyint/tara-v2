//! Announcements: administrators broadcast news, releases and maintenance notices; every signed-in user reads them.
use super::*;

#[derive(Deserialize)]
pub struct NewAnnouncement {
    kind: Option<String>,
    title: String,
    body: String,
    /// Optional lifetime in days; the notice disappears for members afterwards.
    expires_in_days: Option<i64>,
}
fn clean(s: &str, max: usize, what: &str) -> Result<String> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > max {
        return Err(bad(&format!("{what} must be 1-{max} characters")));
    }
    Ok(s.to_owned())
}
fn row_json(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<Uuid,_>("id"), "kind": r.get::<String,_>("kind"),
        "title": r.get::<String,_>("title"), "body": r.get::<String,_>("body"),
        "created": r.get::<String,_>("created"), "expires": r.get::<Option<String>,_>("expires"),
    })
}
/// Members see current notices; administrators also see expired ones (`?scope=all` is not needed, the role decides).
pub async fn list(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let rows = sqlx::query("SELECT id,kind,title,body,created_at::text AS created,expires_at::text AS expires FROM core.akm_announcements WHERE ($1 OR expires_at IS NULL OR expires_at>now()) ORDER BY created_at DESC LIMIT 50")
        .bind(u.role == "admin")
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!(rows.iter().map(row_json).collect::<Vec<_>>())))
}
pub async fn create(
    State(a): State<App>,
    h: HeaderMap,
    Json(b): Json<NewAnnouncement>,
) -> Result<Json<Value>> {
    let u = admin(&a, &h).await?;
    let title = clean(&b.title, 120, "Title")?;
    let body = clean(&b.body, 2000, "Message")?;
    let kind = b.kind.unwrap_or_else(|| "news".into());
    if !["news", "release", "maintenance"].contains(&kind.as_str()) {
        return Err(bad("kind must be news, release or maintenance"));
    }
    if b.expires_in_days.is_some_and(|d| !(1..=365).contains(&d)) {
        return Err(bad("expires_in_days must be between 1 and 365"));
    }
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.akm_announcements(id,kind,title,body,author_id,expires_at) VALUES($1,$2,$3,$4,$5,CASE WHEN $6::bigint IS NULL THEN NULL ELSE now()+make_interval(days=>$6::int) END)")
        .bind(id)
        .bind(&kind)
        .bind(&title)
        .bind(&body)
        .bind(u.id)
        .bind(b.expires_in_days)
        .execute(&a.db)
        .await?;
    Ok(Json(json!({"id": id})))
}
pub async fn remove(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    admin(&a, &h).await?;
    let done = sqlx::query("DELETE FROM core.akm_announcements WHERE id=$1")
        .bind(id)
        .execute(&a.db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(Error(
            StatusCode::NOT_FOUND,
            "Announcement not found".into(),
        ));
    }
    Ok(Json(json!({"ok": true})))
}
