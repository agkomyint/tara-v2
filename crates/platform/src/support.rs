//! Support tickets: any signed-in user can ask the administrators for help and follow the thread.
use super::*;
use axum::extract::Query;

#[derive(Deserialize)]
pub struct NewTicket {
    subject: String,
    body: String,
}
#[derive(Deserialize)]
pub struct Reply {
    body: String,
}
#[derive(Deserialize)]
pub struct StatusBody {
    status: String,
}
#[derive(Deserialize)]
pub struct ListParams {
    scope: Option<String>,
}
fn clean(s: &str, max: usize, what: &str) -> Result<String> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > max {
        return Err(bad(&format!("{what} must be 1-{max} characters")));
    }
    Ok(s.to_owned())
}
async fn load(a: &App, u: &User, id: Uuid) -> Result<(Uuid, String, String)> {
    let row = sqlx::query("SELECT user_id,subject,status FROM core.akm_tickets WHERE id=$1")
        .bind(id)
        .fetch_optional(&a.db)
        .await?
        .filter(|r| u.role == "admin" || r.get::<Uuid, _>("user_id") == u.id)
        .ok_or(Error(StatusCode::NOT_FOUND, "Ticket not found".into()))?;
    Ok((row.get("user_id"), row.get("subject"), row.get("status")))
}
pub async fn list(
    State(a): State<App>,
    h: HeaderMap,
    Query(p): Query<ListParams>,
) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let all = p.scope.as_deref() == Some("all");
    if all && u.role != "admin" {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "Administrator access required".into(),
        ));
    }
    let rows = sqlx::query("SELECT t.id,t.subject,t.status,t.created_at::text AS created,t.updated_at::text AS updated,u.email,(SELECT count(*) FROM core.akm_ticket_messages m WHERE m.ticket_id=t.id)::bigint AS messages FROM core.akm_tickets t JOIN core.akm_users u ON u.id=t.user_id WHERE ($2 OR t.user_id=$1) ORDER BY (t.status='closed'), t.updated_at DESC LIMIT 200")
        .bind(u.id)
        .bind(all)
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!(
        rows.iter()
            .map(|r| json!({
                "id": r.get::<Uuid,_>("id"), "subject": r.get::<String,_>("subject"),
                "status": r.get::<String,_>("status"), "created": r.get::<String,_>("created"),
                "updated": r.get::<String,_>("updated"), "email": r.get::<String,_>("email"),
                "messages": r.get::<i64,_>("messages"),
            }))
            .collect::<Vec<_>>()
    )))
}
pub async fn create(
    State(a): State<App>,
    h: HeaderMap,
    Json(b): Json<NewTicket>,
) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let subject = clean(&b.subject, 120, "Subject")?;
    let body = clean(&b.body, 4000, "Message")?;
    let open: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM core.akm_tickets WHERE user_id=$1 AND status<>'closed'",
    )
    .bind(u.id)
    .fetch_one(&a.db)
    .await?;
    if open >= 10 {
        return Err(Error(
            StatusCode::TOO_MANY_REQUESTS,
            "You have too many open tickets; close one first.".into(),
        ));
    }
    let id = Uuid::new_v4();
    let mut tx = a.db.begin().await?;
    sqlx::query("INSERT INTO core.akm_tickets(id,user_id,subject) VALUES($1,$2,$3)")
        .bind(id)
        .bind(u.id)
        .bind(&subject)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO core.akm_ticket_messages(id,ticket_id,author_id,staff,body) VALUES($1,$2,$3,false,$4)")
        .bind(Uuid::new_v4())
        .bind(id)
        .bind(u.id)
        .bind(&body)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"id": id})))
}
pub async fn show(State(a): State<App>, h: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let (owner, subject, status) = load(&a, &u, id).await?;
    let email: String = sqlx::query_scalar("SELECT email FROM core.akm_users WHERE id=$1")
        .bind(owner)
        .fetch_one(&a.db)
        .await?;
    let rows = sqlx::query("SELECT m.id,m.body,m.staff,m.created_at::text AS time,u.email FROM core.akm_ticket_messages m JOIN core.akm_users u ON u.id=m.author_id WHERE m.ticket_id=$1 ORDER BY m.created_at")
        .bind(id)
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!({
        "id": id, "subject": subject, "status": status, "email": email,
        "messages": rows.iter().map(|r| {
            let staff = r.get::<bool,_>("staff");
            json!({
                "id": r.get::<Uuid,_>("id"), "body": r.get::<String,_>("body"),
                "staff": staff, "time": r.get::<String,_>("time"),
                "author": if staff { "Support".to_string() } else { r.get::<String,_>("email") },
            })
        }).collect::<Vec<_>>(),
    })))
}
pub async fn reply(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<Uuid>,
    Json(b): Json<Reply>,
) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let body = clean(&b.body, 4000, "Message")?;
    let (owner, _, _) = load(&a, &u, id).await?;
    let staff = u.role == "admin" && owner != u.id;
    let mut tx = a.db.begin().await?;
    sqlx::query("INSERT INTO core.akm_ticket_messages(id,ticket_id,author_id,staff,body) VALUES($1,$2,$3,$4,$5)")
        .bind(Uuid::new_v4())
        .bind(id)
        .bind(u.id)
        .bind(staff)
        .bind(&body)
        .execute(&mut *tx)
        .await?;
    // A staff reply marks the ticket answered; a customer reply reopens it.
    sqlx::query("UPDATE core.akm_tickets SET status=$2,updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(if staff { "answered" } else { "open" })
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"ok": true})))
}
pub async fn set_status(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<Uuid>,
    Json(b): Json<StatusBody>,
) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    load(&a, &u, id).await?;
    if !["open", "closed"].contains(&b.status.as_str()) {
        return Err(bad("status must be open or closed"));
    }
    sqlx::query("UPDATE core.akm_tickets SET status=$2,updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(&b.status)
        .execute(&a.db)
        .await?;
    Ok(Json(json!({"status": b.status})))
}
