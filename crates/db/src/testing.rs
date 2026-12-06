//! Postgres for tests. They run against `TEST_DATABASE_URL`, an empty throwaway database.

use sqlx::PgPool;

/// The auth service's own migrations, so the core is tested against the tables it really reads. Each is
/// applied unless its check already finds it.
const AUTH_SQL: [(&str, &str); 3] = [
    (
        "SELECT to_regclass('public.\"user\"') IS NOT NULL",
        include_str!("../../../services/api/drizzle/0000_init.sql"),
    ),
    (
        "SELECT to_regclass('public.hq_session') IS NOT NULL",
        include_str!("../../../services/api/drizzle/0001_hq.sql"),
    ),
    (
        "SELECT to_regclass('public.oauth_consent') IS NOT NULL",
        include_str!("../../../services/api/drizzle/0002_polite_the_captain.sql"),
    ),
];

/// `None` (the test returns early) when there is no test database. CI must have one, so there it panics.
pub async fn pool() -> Option<PgPool> {
    Some(ready(&url()?, 5).await)
}

/// A database of the test's own, for tests that run workers: a shared one would hand them each other's work.
pub async fn fresh_pool() -> Option<PgPool> {
    // Few each: every test running at once holds its own, and a server allows about a hundred.
    fresh_pool_of(4).await
}

/// The same with as many connections as a core copy holds, for load runs.
pub async fn fresh_pool_of(connections: u32) -> Option<PgPool> {
    let url = url()?;
    let name = format!("tara_test_{}", uuid::Uuid::new_v4().simple());
    let admin = crate::connect(&url, 1).await.expect("test database");
    sqlx::query(&format!("CREATE DATABASE {name}")).execute(&admin).await.expect("create database");
    admin.close().await;
    let (base, query) = url.split_once('?').map_or((url.as_str(), String::new()), |(b, q)| (b, format!("?{q}")));
    let server = &base[..base.rfind('/').expect("a database name in the url")];
    Some(ready(&format!("{server}/{name}{query}"), connections).await)
}

fn url() -> Option<String> {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("CI").is_none(),
            "CI must set TEST_DATABASE_URL: database tests may not be skipped"
        );
        eprintln!("skipped: set TEST_DATABASE_URL to run the database tests");
        return None;
    };
    Some(url)
}

async fn ready(url: &str, connections: u32) -> PgPool {
    let db = crate::connect(url, connections).await.expect("test database");
    let mut tx = db.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(714702903185)").execute(&mut *tx).await.unwrap();
    for (check, sql) in AUTH_SQL {
        let ready: bool = sqlx::query_scalar(check).fetch_one(&mut *tx).await.unwrap();
        if !ready {
            for statement in sql.split("--> statement-breakpoint") {
                sqlx::query(statement).execute(&mut *tx).await.unwrap();
            }
        }
    }
    tx.commit().await.unwrap();
    crate::migrate(&db).await.expect("migrations");
    db
}
