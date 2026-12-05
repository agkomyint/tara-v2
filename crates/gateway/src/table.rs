//! The routing table in use: a snapshot of `core.model_route` and `core.model_price`, replaced whole when
//! reloaded, so a request sees one version of it from start to end.
use std::collections::HashMap;

use sqlx::{PgPool, Row};

use crate::config::{Price, Route};

#[derive(Default)]
pub struct Table {
    pub routes: Vec<Route>,
    pub prices: HashMap<String, Price>,
}

impl Table {
    pub fn routes_for(&self, model: &str, kind: &str) -> Vec<&Route> {
        self.routes.iter().filter(|r| r.enabled && r.kind == kind && r.alias == model).collect()
    }

    pub fn price(&self, model: &str) -> Option<&Price> {
        self.prices.get(model)
    }
}

/// Adds what the file has and the database does not. What is already there is left as it is.
pub async fn seed(db: &PgPool, file: &Table) -> Result<(), sqlx::Error> {
    let mut tx = db.begin().await?;
    for route in &file.routes {
        sqlx::query(
            "INSERT INTO core.model_route (alias, provider, upstream_model, kind, priority, enabled)
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING",
        )
        .bind(&route.alias)
        .bind(&route.provider)
        .bind(&route.upstream_model)
        .bind(&route.kind)
        .bind(route.priority)
        .bind(route.enabled)
        .execute(&mut *tx)
        .await?;
    }
    for (alias, price) in &file.prices {
        sqlx::query(
            "INSERT INTO core.model_price (alias, input_usd_per_million, output_usd_per_million, request_units)
             VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        )
        .bind(alias)
        .bind(&price.input_usd_per_million)
        .bind(&price.output_usd_per_million)
        .bind(price.request_units)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await
}

pub async fn load(db: &PgPool, disabled_providers: &[String]) -> Result<Table, sqlx::Error> {
    let routes = sqlx::query(
        "SELECT alias, provider, upstream_model, kind, priority, enabled FROM core.model_route
         ORDER BY alias, priority, provider",
    )
    .fetch_all(db)
    .await?
    .into_iter()
    .map(|row| {
        let provider: String = row.get("provider");
        Route {
            alias: row.get("alias"),
            upstream_model: row.get("upstream_model"),
            kind: row.get("kind"),
            priority: row.get("priority"),
            enabled: row.get::<bool, _>("enabled") && !disabled_providers.contains(&provider),
            provider,
        }
    })
    .collect();
    let prices = sqlx::query("SELECT alias, input_usd_per_million, output_usd_per_million, request_units FROM core.model_price")
        .fetch_all(db)
        .await?
        .into_iter()
        .map(|row| {
            let price = Price {
                input_usd_per_million: row.get("input_usd_per_million"),
                output_usd_per_million: row.get("output_usd_per_million"),
                request_units: row.get("request_units"),
            };
            (row.get("alias"), price)
        })
        .collect();
    Ok(Table { routes, prices })
}
