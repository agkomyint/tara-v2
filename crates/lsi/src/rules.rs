//! What LSI accepts, decided here only. Light text: no files, no attachments; a long body is hosted elsewhere and linked.
use serde::Deserialize;
use serde_json::Value;
use tara_db::{Result, bad};

pub const MAX_SUBMISSION_BYTES: usize = 100_000;
pub const MAX_LIMIT: i64 = 50;
/// Per person, per day: new findings and new questions.
pub const RESEARCH_PER_DAY: i64 = 20;
pub const QUESTIONS_PER_DAY: i64 = 50;

pub fn domain_slug(text: &str) -> bool {
    let b = text.as_bytes();
    (2..=41).contains(&b.len()) && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

fn coded(text: &str, prefix: &str) -> bool {
    text.strip_prefix(prefix).is_some_and(|n| n.len() == 6 && n.bytes().all(|c| c.is_ascii_digit()))
}
pub fn research_id(text: &str) -> bool {
    coded(text, "LSI-R-")
}
pub fn question_id(text: &str) -> bool {
    coded(text, "LSI-Q-")
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Relation {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Provenance {
    pub tool: String,
    pub version: Option<String>,
    pub models: Option<Vec<String>>,
    pub cost_usd: Option<f64>,
    pub run_id: Option<String>,
}

/// A Universal Research Submission.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Submission {
    pub title: String,
    pub domain: String,
    pub topic: Option<String>,
    pub question: String,
    pub hypothesis: Option<String>,
    pub method: String,
    pub findings: Vec<String>,
    pub limitations: String,
    pub conclusion: String,
    #[serde(default)]
    pub open_questions: Vec<String>,
    #[serde(default)]
    pub references: Vec<String>,
    pub answers_question: String,
    #[serde(default)]
    pub relations: Vec<Relation>,
    pub provenance: Option<Provenance>,
}

fn text(name: &str, value: &str, min: usize, max: usize) -> Result<()> {
    let n = value.trim().chars().count();
    if n < min || n > max || value.contains('\0') {
        return Err(bad(&format!("{name} must be {min} to {max} characters")));
    }
    Ok(())
}

impl Submission {
    pub fn parse(arguments: Value) -> Result<Self> {
        if arguments.to_string().len() > MAX_SUBMISSION_BYTES {
            return Err(bad("A submission is at most 100,000 bytes: host larger data elsewhere and link it"));
        }
        let mut arguments = arguments;
        // Evidence was removed from LSI; a submitter that still sends it is tolerated.
        if let Some(map) = arguments.as_object_mut() {
            map.remove("evidence");
        }
        let input: Self = serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid submission: {error}")))?;
        input.check()?;
        Ok(input)
    }

    fn check(&self) -> Result<()> {
        text("title", &self.title, 3, 300)?;
        if !domain_slug(&self.domain) {
            return Err(bad("domain is an id from list_domains"));
        }
        text("question", &self.question, 10, 20_000)?;
        if let Some(h) = &self.hypothesis {
            text("hypothesis", h, 1, 20_000)?;
        }
        text("method", &self.method, 10, 20_000)?;
        if self.findings.is_empty() || self.findings.len() > 100 {
            return Err(bad("findings holds 1 to 100 items"));
        }
        for finding in &self.findings {
            text("a finding", finding, 1, 20_000)?;
        }
        text("limitations", &self.limitations, 1, 20_000)?;
        text("conclusion", &self.conclusion, 1, 20_000)?;
        if self.open_questions.len() > 50 || self.references.len() > 200 || self.relations.len() > 100 {
            return Err(bad("Too many open_questions (50), references (200) or relations (100)"));
        }
        for item in &self.open_questions {
            text("an open question", item, 1, 20_000)?;
        }
        for item in &self.references {
            text("a reference", item, 1, 1000)?;
        }
        if !question_id(&self.answers_question) {
            return Err(bad("answers_question is a question id like LSI-Q-000001; find or add one first"));
        }
        for relation in &self.relations {
            if !research_id(&relation.id) || !["supporting", "conflicting", "related"].contains(&relation.kind.as_str()) {
                return Err(bad("A relation is {type: supporting|conflicting|related, id: LSI-R-000001}"));
            }
        }
        if let Some(p) = &self.provenance {
            text("provenance.tool", &p.tool, 1, 60)?;
            if p.cost_usd.is_some_and(|c| !(0.0..=1_000_000.0).contains(&c)) || p.models.as_ref().is_some_and(|m| m.len() > 10) {
                return Err(bad("provenance has at most 10 models and a cost of 0 to 1,000,000"));
            }
        }
        Ok(())
    }
}

/// A question anyone can add.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewQuestion {
    pub text: String,
    pub domain: String,
    pub topic: Option<String>,
}

impl NewQuestion {
    pub fn check(&self) -> Result<()> {
        text("text", &self.text, 10, 1000)?;
        if !domain_slug(&self.domain) {
            return Err(bad("domain is an id from list_domains"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn urs() -> Value {
        json!({"title": "Does X help Y", "domain": "physics", "question": "What does X do to Y?", "method": "We measured it twice.",
            "findings": ["Y rose"], "limitations": "Small sample", "conclusion": "X helps a little", "answers_question": "LSI-Q-000012"})
    }

    #[test]
    fn a_complete_submission_passes_and_each_gap_is_refused() {
        assert!(Submission::parse(urs()).is_ok());
        for (field, value) in [
            ("title", json!("ab")),
            ("domain", json!("Physics!")),
            ("findings", json!([])),
            ("answers_question", json!("12")),
            ("extra", json!(1)),
        ] {
            let mut bad = urs();
            bad[field] = value;
            assert!(Submission::parse(bad).is_err(), "{field}");
        }
    }

    #[test]
    fn evidence_is_ignored_and_ids_are_exact() {
        let mut old = urs();
        old["evidence"] = json!([{"type": "x"}]);
        assert!(Submission::parse(old).is_ok());
        assert!(research_id("LSI-R-000001") && !research_id("LSI-R-1") && !research_id("LSI-Q-000001"));
        assert!(question_id("LSI-Q-123456") && !question_id("lsi-q-123456"));
    }

    #[test]
    fn a_huge_body_is_refused() {
        let mut big = urs();
        big["method"] = json!("x".repeat(MAX_SUBMISSION_BYTES));
        assert!(Submission::parse(big).is_err());
    }
}
