//! A run holds credit, settles on the seconds used, refunds when we fail, and is the account's own.
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_tarafold::{Done, Failure, Job, MIN_CHARGE, Runner, Settings, Tarafold};
use uuid::Uuid;

async fn account(db: &PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'T', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    tara_wallet::grant(db, id, 10_000, &format!("t:{id}"), "test").await.unwrap();
    id
}

fn runner(result: fn() -> Result<Done, Failure>) -> Runner {
    Arc::new(move |_job: Job| Box::pin(async move { result() }))
}

fn settings() -> Settings {
    Settings {
        dataset: "lab".into(),
        targets: vec!["y".into()],
        controls: vec!["x".into()],
        prefer: vec![],
        require: vec![],
        suggest: None,
        ordered: false,
    }
}

async fn finished(tool: &Tarafold, who: Uuid, id: Uuid) -> serde_json::Value {
    for _ in 0..100 {
        let got = tool.get(who, id, false).await.unwrap();
        if got["status"] == "done" || got["status"] == "failed" {
            return got;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the run did not finish");
}

#[tokio::test]
async fn a_run_is_charged_and_a_failure_of_ours_is_free() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let (good, broken) = (
        Tarafold::new(
            db.clone(),
            Some(runner(|| {
                Ok(Done {
                    report: json!({"equations": []}),
                    html: "<p>x</p>".into(),
                })
            })),
        ),
        Tarafold::new(db.clone(), Some(runner(|| Err(Failure::Ours("no disk".into()))))),
    );
    let (me, other) = (account(&db).await, account(&db).await);

    good.add_dataset(me, "lab", "x,y\n1,2\n2,4\n3,6\n").await.unwrap();
    let queued = good.analyze(me, settings(), "k1").await.unwrap();
    let id: Uuid = queued["id"].as_str().unwrap().parse().unwrap();
    // Asking again with the same key makes no second run.
    assert_eq!(good.analyze(me, settings(), "k1").await.unwrap()["id"], queued["id"]);
    tokio::spawn(good.clone().work());
    let done = finished(&good, me, id).await;
    assert_eq!(done["status"], "done");
    assert_eq!(done["charged"], MIN_CHARGE);
    assert_eq!(tara_wallet::balance(&db, me).await.unwrap().paid, 10_000 - MIN_CHARGE);

    // Someone else's run, and someone else's dataset, are not there.
    assert_eq!(good.get(other, id, false).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(good.analyze(other, settings(), "k2").await.unwrap_err().0, StatusCode::NOT_FOUND);

    broken.add_dataset(other, "lab", "x,y\n1,2\n2,4\n3,6\n").await.unwrap();
    let id: Uuid = broken.analyze(other, settings(), "k3").await.unwrap()["id"].as_str().unwrap().parse().unwrap();
    tokio::spawn(broken.clone().work());
    assert_eq!(finished(&broken, other, id).await["status"], "failed");
    assert_eq!(tara_wallet::balance(&db, other).await.unwrap().paid, 10_000);
}

#[tokio::test]
async fn nothing_runs_without_a_program_or_enough_credit() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let off = Tarafold::new(db.clone(), None);
    let me = account(&db).await;
    off.add_dataset(me, "lab", "x,y\n1,2\n2,4\n").await.unwrap();
    assert_eq!(off.analyze(me, settings(), "k").await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);

    let on = Tarafold::new(db.clone(), Some(runner(|| Err(Failure::Late))));
    let poor = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'P', $2, true)")
        .bind(poor)
        .bind(format!("{poor}@test.local"))
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(poor).execute(&db).await.unwrap();
    on.add_dataset(poor, "lab", "x,y\n1,2\n2,4\n").await.unwrap();
    assert!(on.analyze(poor, settings(), "k").await.is_err());
    assert!(on.list(poor).await.unwrap().is_empty());
}
