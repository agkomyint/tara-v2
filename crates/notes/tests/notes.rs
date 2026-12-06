//! Against a real database, through the same actions Tara and programs use.
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_notes::Notes;
use uuid::Uuid;

async fn member(db: &PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'N', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

async fn run(notes: &Notes, who: Uuid, name: &str, arguments: Value) -> Result<Value, StatusCode> {
    let once = Uuid::new_v4().to_string();
    notes.run(who, name, arguments, &once).await.map_err(|error| error.0)
}

#[tokio::test]
async fn only_the_owner_reads_or_changes_a_note() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let notes = Notes::new(db.clone());
    let (owner, other) = (member(&db).await, member(&db).await);
    let report = json!({"title": "Bagan hotels", "markdown": "# Found\n100% quiet"});
    let made = notes.run(owner, "write_note", report.clone(), "same").await.unwrap();
    // The same request again makes no second note.
    assert_eq!(notes.run(owner, "write_note", report, "same").await.unwrap(), made);
    let id = made["noteId"].clone();

    let read = run(&notes, owner, "read_note", json!({"noteId": id})).await.unwrap();
    assert_eq!((&read["title"], &read["markdown"]), (&json!("Bagan hotels"), &json!("# Found\n100% quiet")));
    for (query, found) in [("", 1), ("QUIET bagan", 1), ("100%", 1), ("noisy", 0), ("_", 0)] {
        let list = run(&notes, owner, "list_notes", json!({"query": query})).await.unwrap();
        assert_eq!(list["notes"].as_array().unwrap().len(), found, "{query}");
    }

    assert_eq!(run(&notes, other, "read_note", json!({"noteId": id})).await, Err(StatusCode::NOT_FOUND));
    let theft = json!({"noteId": id, "markdown": "mine now"});
    assert_eq!(run(&notes, other, "update_note", theft).await, Err(StatusCode::NOT_FOUND));
    assert_eq!(run(&notes, other, "list_notes", json!({})).await.unwrap()["notes"], json!([]));

    run(&notes, owner, "update_note", json!({"noteId": id, "archived": true})).await.unwrap();
    assert_eq!(run(&notes, owner, "list_notes", json!({})).await.unwrap()["notes"], json!([]));
    let kept = run(&notes, owner, "list_notes", json!({"archived": true})).await.unwrap();
    assert_eq!(kept["notes"][0]["id"], id);
    let back = run(&notes, owner, "update_note", json!({"noteId": id, "archived": false})).await.unwrap();
    assert_eq!(back["archived"], false);
    assert_eq!(
        run(&notes, owner, "read_note", json!({"noteId": id})).await.unwrap()["markdown"],
        "# Found\n100% quiet"
    );

    for refused in [json!({"title": " ", "markdown": ""}), json!({"title": "t", "markdown": "x".repeat(40_001)})] {
        assert_eq!(run(&notes, owner, "write_note", refused).await, Err(StatusCode::BAD_REQUEST));
    }
}
