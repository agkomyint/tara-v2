//! Templates: which sections the composer shows for each kind of thing.
//!
//! Config in code, not schema: adding a kind or a dimension needs no migration.
//! Mirrored in `apps/web/lib/reviews/templates.ts` for the composer UI.
/// (kind, evaluation dimensions, relationships the writer may pick from).
const TEMPLATES: &[(&str, &[&str], &[&str])] = &[
    (
        "company",
        &["leadership", "culture", "stability", "growth"],
        &["employee", "former-employee", "investor", "customer", "partner"],
    ),
    ("brand", &["trust", "quality", "consistency", "support"], &["customer", "partner"]),
    (
        "person",
        &["communication", "reliability", "expertise"],
        &["colleague", "manager", "report", "client", "collaborator"],
    ),
    (
        "job",
        &["salary", "workload", "management", "benefits", "growth"],
        &["employee", "former-employee", "candidate"],
    ),
    (
        "product",
        &["quality", "performance", "durability", "usability", "value"],
        &["customer", "owner"],
    ),
    (
        "software",
        &["features", "reliability", "support", "pricing", "usability"],
        &["user", "customer"],
    ),
    ("hotel", &["cleanliness", "location", "service", "value", "comfort"], &["guest"]),
    ("place", &["location", "atmosphere", "value"], &["visitor"]),
    ("food", &["taste", "quality", "value", "service"], &["customer"]),
    ("service", &["reliability", "delivery", "support", "value"], &["customer", "client"]),
    ("app", &["features", "reliability", "support", "pricing", "usability"], &["user"]),
    ("university", &["teaching", "facilities", "career", "community"], &["student", "alumni"]),
    ("crypto", &["technology", "team", "tokenomics", "community"], &["holder", "user", "investor"]),
    ("token", &["technology", "team", "tokenomics", "community"], &["holder", "user", "investor"]),
    ("protocol", &["technology", "security", "fees", "community"], &["user", "investor"]),
    ("chain", &["technology", "security", "fees", "ecosystem"], &["user", "investor"]),
];

/// Dimensions the composer offers for a kind. Unknown kinds get the generic set.
pub fn dimensions_for(kind: &str) -> &'static [&'static str] {
    TEMPLATES
        .iter()
        .find(|(name, _, _)| *name == kind)
        .map(|(_, dimensions, _)| *dimensions)
        .unwrap_or(&["quality", "value"])
}

/// Relationships the composer offers for a kind.
pub fn relationships_for(kind: &str) -> &'static [&'static str] {
    TEMPLATES
        .iter()
        .find(|(name, _, _)| *name == kind)
        .map(|(_, _, relationships)| *relationships)
        .unwrap_or(&["customer", "user"])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_and_unknown_kinds_have_sections() {
        assert!(dimensions_for("company").contains(&"culture"));
        assert_eq!(dimensions_for("something-new"), &["quality", "value"]);
        assert!(relationships_for("job").contains(&"candidate"));
    }
}
