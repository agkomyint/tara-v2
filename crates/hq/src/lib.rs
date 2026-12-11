//! HQ: what staff can do. This crate owns `core.staff`, `core.hq_invite` and `core.audit`.
//!
//! Every route is listed once in `ROUTES` with the permission it needs, and the router is built from that
//! list, so none can be added without one. Anything that changes money or access writes its audit row in the
//! same transaction as the change. These routes are served on a private port only, never beside the public API.
#![forbid(unsafe_code)]

mod access;
mod audit;
mod mail;
mod routes;
mod staff;

use std::sync::Arc;

pub use access::Permission;
pub use mail::Mail;
pub use routes::{Access, ROUTES, router};
use serde_json::Value;
use sqlx::PgPool;
pub use staff::{Invite, add_owner};

#[derive(Clone)]
pub struct Hq {
    pub db: PgPool,
    /// Where HQ's pages are served from. Changes are accepted from here only.
    pub origin: String,
    /// The request header that carries the visitor's address, if a trusted proxy sets one.
    pub address_header: Option<String>,
    /// Counts from this copy of the core, shown beside the numbers in the database.
    pub tools: Arc<dyn Fn() -> Value + Send + Sync>,
    /// Sends a new staff member their link. Without it the link is only shown to whoever made it.
    pub mail: Option<Mail>,
}
