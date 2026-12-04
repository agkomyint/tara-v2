//! Postgres for tests. They run against `TEST_DATABASE_URL`, an empty throwaway database.

use sqlx::PgPool;

/// The auth service's own migrations, so the core is tested against the tables it really reads. Each is
/// applied unless its check already finds it.
const AUTH_SQL: [(&str, &str); 2] = [
    (
        "SELECT to_regclass('public.\"user\"') IS NOT NULL",
        include_str!("../../../services/api/drizzle/0000_init.sql"),
    ),
    (
        "SELECT to_regclass('public.hq_session') IS NOT NULL",
        include_str!("../../../services/api/drizzle/0001_hq.sql"),
    ),
];

/// `None` (the test returns early) when there is no test database. CI must have one, so there it panics.
pub async fn pool() -> Option<PgPool> {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("CI").is_none(),
            "CI must set TEST_DATABASE_URL: database tests may not be skipped"
        );
        eprintln!("skipped: set TEST_DATABASE_URL to run the database tests");
        return None;
    };
    let db = crate::connect(&url, 5).await.expect("test database");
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
    Some(db)
}
