//! Against a real database, through the same actions Tara and programs use.
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_gather::Gather;
use uuid::Uuid;

async fn member(db: &PgPool, name: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, $2, $3, true)")
        .bind(id)
        .bind(name)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

async fn run(gather: &Gather, who: Uuid, name: &str, arguments: Value) -> Result<Value, StatusCode> {
    let once = Uuid::new_v4().to_string();
    gather.run(who, name, arguments, &once).await.map_err(|error| error.0)
}

async fn meet(gather: &Gather, who: Uuid, language: &str) -> Value {
    // Two words in common clear the bar a new arrival starts with.
    run(gather, who, "meet_someone", json!({"topic": "rust games", "languages": [language]}))
        .await
        .unwrap()
}

/// A language of one test's own, so another test's people are never offered.
fn language() -> String {
    format!("l{}", Uuid::new_v4().simple())
}

#[tokio::test]
async fn two_who_say_yes_get_one_call() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let gather = Gather::new(db.clone());
    let (a, b) = (member(&db, "Mya Win").await, member(&db, "Ko Lin").await);
    let language = language();

    assert_eq!(meet(&gather, a, &language).await["status"], "waiting");
    let found = meet(&gather, b, &language).await;
    assert_eq!(
        (&found["status"], &found["partner"]["name"], &found["ready"]),
        (&json!("found"), &json!("Mya"), &json!(false))
    );
    let text = found.to_string();
    assert!(!text.contains("test.local") && !text.contains(&a.to_string()), "nothing that says who");

    assert_eq!(run(&gather, a, "accept_match", json!({})).await.unwrap()["ready"], true);
    let go = run(&gather, b, "accept_match", json!({})).await.unwrap();
    assert_eq!(go["status"], "go");
    assert_eq!(run(&gather, a, "meet_status", json!({})).await.unwrap(), go);
    assert_eq!(run(&gather, a, "meet_status", json!({})).await.unwrap()["status"], "idle");
    // No video server in tests: a real call is known, a made-up one is not.
    let code = go["code"].as_str().unwrap();
    assert_eq!(gather.join(a, code).await.err().unwrap().0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(gather.join(a, "aaa-aaa-aaa").await.err().unwrap().0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn turning_one_down_keeps_the_other_waiting() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let gather = Gather::new(db.clone());
    let (a, b) = (member(&db, "A").await, member(&db, "B").await);
    let language = language();
    meet(&gather, a, &language).await;
    meet(&gather, b, &language).await;
    run(&gather, a, "accept_match", json!({})).await.unwrap();
    run(&gather, b, "stop_meeting", json!({})).await.unwrap();
    assert_eq!(run(&gather, a, "meet_status", json!({})).await.unwrap()["status"], "waiting");
    // Not offered each other again at once.
    assert_eq!(meet(&gather, b, &language).await["status"], "waiting");
    assert_eq!(run(&gather, a, "accept_match", json!({})).await, Err(StatusCode::CONFLICT));
    run(&gather, a, "stop_meeting", json!({})).await.unwrap();
    run(&gather, b, "stop_meeting", json!({})).await.unwrap();
}

#[tokio::test]
async fn the_blocked_are_never_offered_and_a_call_is_started_once() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let gather = Gather::new(db.clone());
    let (a, b) = (member(&db, "A").await, member(&db, "B").await);
    let language = language();
    sqlx::query("INSERT INTO core.block (blocker_id, blocked_id) VALUES ($1, $2)")
        .bind(a)
        .bind(b)
        .execute(&db)
        .await
        .unwrap();
    meet(&gather, a, &language).await;
    assert_eq!(meet(&gather, b, &language).await["status"], "waiting");
    run(&gather, a, "stop_meeting", json!({})).await.unwrap();
    run(&gather, b, "stop_meeting", json!({})).await.unwrap();

    let first = gather.run(a, "start_call", json!({}), "same").await.unwrap();
    assert_eq!(gather.run(a, "start_call", json!({}), "same").await.unwrap(), first);
    assert_eq!(run(&gather, a, "meet_someone", json!({"languages": []})).await, Err(StatusCode::BAD_REQUEST));
}

/// A profile that fits `give` for `want`, free all week.
fn profile(language: &str, give: &str, want: &str) -> Value {
    let all_week: Vec<Value> = (0..7).map(|day| json!({"day": day, "start": "00:00", "end": "24:00"})).collect();
    json!({
        "optedIn": true, "canHelp": give, "lookingFor": want, "languages": [language],
        "timezone": "Asia/Yangon", "availability": all_week,
    })
}

async fn save(gather: &Gather, who: Uuid, profile: Value) {
    run(gather, who, "save_meeting_profile", profile).await.unwrap();
}

#[tokio::test]
async fn a_round_proposes_and_two_who_say_again_make_a_circle() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let gather = Gather::new(db.clone());
    let (a, b) = (member(&db, "Aye Chan").await, member(&db, "Bo Bo").await);
    let language = language();
    save(&gather, a, profile(&language, "rust", "pixel art")).await;
    save(&gather, b, profile(&language, "pixel art", "rust")).await;

    gather.round().await.unwrap();
    let mine = run(&gather, a, "my_meetings", json!({})).await.unwrap()["meetings"][0].clone();
    assert_eq!(
        (&mine["status"], &mine["code"], &mine["people"][0]["name"]),
        (&json!("proposed"), &Value::Null, &json!("Bo"))
    );
    assert!(!mine.to_string().contains(&b.to_string()), "nothing that says who");
    let id = mine["meetingId"].clone();
    let answer = |who, answer: &str| {
        let arguments = json!({"meetingId": id, "answer": answer});
        let gather = gather.clone();
        async move { run(&gather, who, "answer_meeting", arguments).await }
    };
    answer(a, "accept").await.unwrap();
    answer(b, "accept").await.unwrap();
    let confirmed = run(&gather, a, "my_meetings", json!({})).await.unwrap()["meetings"][0].clone();
    assert_eq!(confirmed["status"], "confirmed");
    let code = confirmed["code"].as_str().unwrap();
    assert_eq!(gather.room(a, code).await.unwrap()["kind"], "planned");
    let outsider = member(&db, "C").await;
    assert_eq!(gather.room(outsider, code).await.unwrap(), Value::Null);
    assert_eq!(answer(outsider, "accept").await, Err(StatusCode::NOT_FOUND));
    assert_eq!(answer(a, "decline").await, Err(StatusCode::CONFLICT));
    assert_eq!(answer(a, "again").await, Err(StatusCode::CONFLICT), "not before it has happened");

    sqlx::query("UPDATE core.gather_meeting SET starts_at = now() - interval '1 hour' WHERE id = $1::uuid")
        .bind(id.as_str().unwrap())
        .execute(&db)
        .await
        .unwrap();
    answer(a, "again").await.unwrap();
    assert_eq!(
        run(&gather, a, "my_circle", json!({})).await.unwrap()["people"],
        json!([]),
        "one yes is not enough"
    );
    answer(b, "again").await.unwrap();
    let circle = run(&gather, a, "my_circle", json!({})).await.unwrap();
    assert_eq!((&circle["people"][0]["name"], &circle["people"][0]["metTimes"]), (&json!("Bo"), &json!(1)));

    // Met lately: not proposed again, and not offered in the live queue.
    gather.round().await.unwrap();
    assert_eq!(
        run(&gather, a, "my_meetings", json!({})).await.unwrap()["meetings"].as_array().unwrap().len(),
        1
    );
    meet(&gather, a, &language).await;
    let waiting = meet(&gather, b, &language).await;
    assert_eq!(waiting["status"], "waiting");
    assert!(waiting["check"]["avoided"].as_u64().unwrap() >= 1);

    let seen = gather.inspect().await.unwrap();
    assert!(seen["stats"]["round"]["confirmed"].as_i64().unwrap() >= 1);
    assert!(seen["recent"].as_array().is_some_and(|recent| !recent.is_empty()));
    run(&gather, a, "stop_meeting", json!({})).await.unwrap();
    run(&gather, b, "stop_meeting", json!({})).await.unwrap();
}

#[tokio::test]
async fn the_bar_drops_for_someone_who_has_waited_and_a_live_call_can_be_met_again() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let gather = Gather::new(db.clone());
    let (a, b) = (member(&db, "Aye").await, member(&db, "Bo").await);
    let language = language();
    let wait = |who| {
        let arguments = json!({"languages": [language.clone()]});
        let gather = gather.clone();
        async move { run(&gather, who, "meet_someone", arguments).await.unwrap() }
    };
    wait(a).await;
    let new = wait(b).await;
    assert_eq!(
        (&new["status"], &new["check"]["bar"], &new["check"]["belowBar"]),
        (&json!("waiting"), &json!(3), &json!(1))
    );
    sqlx::query("UPDATE core.gather_queue SET joined_at = now() - interval '4 minutes' WHERE account_id = $1")
        .bind(a)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(run(&gather, b, "meet_status", json!({})).await.unwrap()["status"], "found");
    run(&gather, a, "accept_match", json!({})).await.unwrap();
    let go = run(&gather, b, "accept_match", json!({})).await.unwrap();
    let about = gather.room(a, go["code"].as_str().unwrap()).await.unwrap();
    assert_eq!((&about["kind"], &about["people"]), (&json!("now"), &json!(["Bo"])));
    for who in [a, b] {
        run(&gather, who, "answer_meeting", json!({"meetingId": about["meetingId"], "answer": "again"}))
            .await
            .unwrap();
    }
    assert_eq!(run(&gather, b, "my_circle", json!({})).await.unwrap()["people"][0]["name"], "Aye");
}

#[tokio::test]
async fn a_drop_in_takes_three_besides_the_host() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let gather = Gather::new(db.clone());
    let host = member(&db, "Host").await;
    let made = gather.run(host, "host_open_meeting", json!({"title": "Pixel art"}), "one").await.unwrap();
    assert_eq!(gather.run(host, "host_open_meeting", json!({"title": "Pixel art"}), "one").await.unwrap(), made);
    let id = made["openId"].clone();
    let change = |who, change: &str| {
        let arguments = json!({"openId": id, "change": change});
        let gather = gather.clone();
        async move { run(&gather, who, "change_open_meeting", arguments).await }
    };
    let mut guests = Vec::new();
    for name in ["A", "B", "C", "D"] {
        guests.push(member(&db, name).await);
    }
    let seen = |who| {
        let gather = gather.clone();
        let id = id.clone();
        async move {
            let all = run(&gather, who, "open_meetings", json!({})).await.unwrap();
            all["dropIns"].as_array().unwrap().iter().find(|open| open["openId"] == id).cloned()
        }
    };
    assert_eq!(seen(guests[0]).await.unwrap()["code"], Value::Null, "only those in it get the call");
    assert_eq!(change(host, "join").await, Err(StatusCode::CONFLICT));
    for guest in &guests[..3] {
        assert_eq!(change(*guest, "join").await.unwrap()["code"], made["code"]);
    }
    assert_eq!(change(guests[3], "join").await, Err(StatusCode::CONFLICT));
    assert_eq!(change(guests[3], "cancel").await, Err(StatusCode::NOT_FOUND));
    // A seat given up for longer than the hold goes to the next person.
    let code = made["code"].as_str().unwrap();
    gather.seat(guests[0], code, true).await.unwrap();
    assert_eq!(change(guests[3], "join").await, Err(StatusCode::CONFLICT), "still held");
    sqlx::query("UPDATE core.gather_open_member SET left_at = now() - interval '5 minutes' WHERE account_id = $1")
        .bind(guests[0])
        .execute(&db)
        .await
        .unwrap();
    change(guests[3], "join").await.unwrap();
    assert_eq!(gather.room(guests[3], code).await.unwrap()["title"], "Pixel art");

    sqlx::query("INSERT INTO core.block (blocker_id, blocked_id) VALUES ($1, $2)")
        .bind(host)
        .bind(guests[0])
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(seen(guests[0]).await, None);
    assert_eq!(change(guests[0], "join").await, Err(StatusCode::NOT_FOUND));
    change(host, "cancel").await.unwrap();
    assert_eq!(seen(host).await, None);
    let past = json!({"title": "Too late", "startsAt": "2020-01-01T00:00:00Z"});
    assert_eq!(run(&gather, host, "host_open_meeting", past).await, Err(StatusCode::BAD_REQUEST));
}

#[tokio::test]
async fn a_profile_asks_for_enough_before_opting_in() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let gather = Gather::new(db.clone());
    let a = member(&db, "A").await;
    let save = |arguments: Value| {
        let gather = gather.clone();
        async move { run(&gather, a, "save_meeting_profile", arguments).await }
    };
    assert_eq!(save(json!({"optedIn": true})).await, Err(StatusCode::BAD_REQUEST));
    assert_eq!(save(json!({"timezone": "Mars/Base"})).await, Err(StatusCode::BAD_REQUEST));
    assert_eq!(
        save(json!({"availability": [{"day": 1, "start": "10:00", "end": "09:00"}]})).await,
        Err(StatusCode::BAD_REQUEST)
    );
    let saved = save(json!({"workingOn": "games", "topics": ["Games", "games", " "]})).await.unwrap();
    assert_eq!(saved["profile"]["topics"], json!(["games"]));
    // New sentences without new tags drop the old ones.
    assert_eq!(save(json!({"workingOn": "bread"})).await.unwrap()["profile"]["topics"], json!([]));
}
