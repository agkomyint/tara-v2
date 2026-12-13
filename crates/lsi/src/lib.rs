//! LSI, the research repository: structured findings that answer questions, in domains and topics, written by people and
//! agents and read by anyone. **It has its own database** (`LSI_DATABASE_URL`, its own Neon project): this crate never
//! touches Tara's `core.*` and runs no migrations; the tables are LSI's own (`research`, `questions`, `domains`, ...).
//! Authors are recorded as `tara:<account id>`. Published means it passed these checks, not that it is true.
#![forbid(unsafe_code)]

pub mod rules;
mod tools;

use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use rules::{NewQuestion, Submission};
pub use tools::Spec;

#[derive(Clone)]
pub struct Lsi {
    db: Option<PgPool>,
}

fn missing(what: &str) -> Error {
    Error(StatusCode::NOT_FOUND, format!("There is no such {what}"))
}

fn author(account: Uuid) -> String {
    format!("tara:{account}")
}

/// A research record's start, for lists.
const SUMMARY: &str = "jsonb_build_object('id', r.id, 'title', r.title, 'domain', r.domain_id, 'topic', r.topic_id,
    'question', left(r.question, 300), 'answers', r.answers_question_id, 'createdAt', to_char(r.created_at, 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'))";

impl Lsi {
    /// `None` when no `LSI_DATABASE_URL` is set: the app is listed, and every call says it is off.
    pub fn new(db: Option<PgPool>) -> Self {
        Self { db }
    }

    fn db(&self) -> Result<&PgPool> {
        self.db
            .as_ref()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "LSI is off here: set LSI_DATABASE_URL".into()))
    }

    /// Fields and how much each holds (published findings, open questions).
    pub async fn domains(&self) -> Result<Value> {
        let rows: Vec<Value> = sqlx::query_scalar(
            "SELECT jsonb_build_object('id', d.id, 'name', d.name, 'description', d.description,
                'findings', (SELECT count(*) FROM research r WHERE r.domain_id = d.id AND r.status = 'published'),
                'openQuestions', (SELECT count(*) FROM questions q WHERE q.domain_id = d.id AND q.status = 'open'))
             FROM domains d ORDER BY d.name",
        )
        .fetch_all(self.db()?)
        .await?;
        Ok(json!({"domains": rows}))
    }

    /// Topics of one field.
    pub async fn topics(&self, domain: &str) -> Result<Value> {
        let rows: Vec<Value> = sqlx::query_scalar(
            "SELECT jsonb_build_object('id', id, 'subfield', subfield, 'name', name) FROM topics WHERE domain_id = $1 ORDER BY subfield, name",
        )
        .bind(domain)
        .fetch_all(self.db()?)
        .await?;
        Ok(json!({"topics": rows}))
    }

    /// Published findings; every word of `query` must match, best first. With no query, newest first.
    pub async fn search(&self, query: &str, domain: Option<&str>, topic: Option<&str>, limit: i64, offset: i64) -> Result<Value> {
        let sql = format!(
            "SELECT {SUMMARY} FROM research r WHERE r.status = 'published'
               AND ($1 = '' OR r.search_vector @@ plainto_tsquery('english', $1))
               AND ($2::text IS NULL OR r.domain_id = $2) AND ($3::text IS NULL OR r.topic_id = $3)
             ORDER BY CASE WHEN $1 = '' THEN 0 ELSE ts_rank(r.search_vector, plainto_tsquery('english', $1)) END DESC, r.created_at DESC
             LIMIT $4 OFFSET $5"
        );
        let rows: Vec<Value> = sqlx::query_scalar(&sql)
            .bind(query.trim())
            .bind(domain)
            .bind(topic)
            .bind(limit.clamp(1, rules::MAX_LIMIT))
            .bind(offset.max(0))
            .fetch_all(self.db()?)
            .await?;
        Ok(json!({"results": rows}))
    }

    /// One published finding in full, with what it links to and what links to it.
    pub async fn read(&self, id: &str) -> Result<Value> {
        let record: Option<Value> = sqlx::query_scalar(
            "SELECT jsonb_build_object('id', r.id, 'title', r.title, 'domain', r.domain_id, 'topic', r.topic_id, 'question', r.question,
                'hypothesis', r.hypothesis, 'method', r.method, 'findings', r.findings, 'limitations', r.limitations,
                'conclusion', r.conclusion, 'openQuestions', r.open_questions, 'references', r.\"references\",
                'answers', r.answers_question_id, 'provenance', r.provenance,
                'createdAt', to_char(r.created_at, 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                'relations', COALESCE((SELECT jsonb_agg(jsonb_build_object('type', l.type, 'id', l.to_id, 'title', t.title))
                    FROM research_links l JOIN research t ON t.id = l.to_id AND t.status = 'published' WHERE l.from_id = r.id), '[]'::jsonb),
                'citedBy', COALESCE((SELECT jsonb_agg(jsonb_build_object('type', l.type, 'id', l.from_id, 'title', f.title))
                    FROM research_links l JOIN research f ON f.id = l.from_id AND f.status = 'published' WHERE l.to_id = r.id), '[]'::jsonb))
             FROM research r WHERE r.id = $1 AND r.status = 'published'",
        )
        .bind(id)
        .fetch_optional(self.db()?)
        .await?;
        record.ok_or_else(|| missing("finding"))
    }

    /// Questions people want answered. `status` is open or answered; rejected and proposed ones are never listed.
    pub async fn questions(&self, query: &str, domain: Option<&str>, topic: Option<&str>, status: Option<&str>, limit: i64, offset: i64) -> Result<Value> {
        if status.is_some_and(|s| s != "open" && s != "answered") {
            return Err(bad("status is open or answered"));
        }
        let rows: Vec<Value> = sqlx::query_scalar(
            "SELECT jsonb_build_object('id', q.id, 'text', q.text, 'domain', q.domain_id, 'topic', q.topic_id, 'status', q.status,
                'answeredBy', (SELECT count(*) FROM research r WHERE r.answers_question_id = q.id AND r.status = 'published'))
             FROM questions q WHERE q.status IN ('open', 'answered') AND ($1::text IS NULL OR q.status::text = $1)
               AND ($2::text IS NULL OR q.domain_id = $2) AND ($3::text IS NULL OR q.topic_id = $3)
               AND ($4 = '' OR q.search_vector @@ plainto_tsquery('english', $4))
             ORDER BY q.created_at DESC LIMIT $5 OFFSET $6",
        )
        .bind(status)
        .bind(domain)
        .bind(topic)
        .bind(query.trim())
        .bind(limit.clamp(1, rules::MAX_LIMIT))
        .bind(offset.max(0))
        .fetch_all(self.db()?)
        .await?;
        Ok(json!({"questions": rows}))
    }

    /// Published findings that overlap an idea (any word may match, best first): check before researching it again.
    pub async fn similar(&self, text: &str, limit: i64) -> Result<Vec<Value>> {
        let mut words: Vec<String> = Vec::new();
        for word in text.to_lowercase().split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| w.len() >= 3) {
            if !words.iter().any(|seen| seen == word) && words.len() < 30 {
                words.push(word.into());
            }
        }
        if words.is_empty() {
            return Ok(vec![]);
        }
        let sql = "SELECT jsonb_build_object('id', r.id, 'title', r.title, 'domain', r.domain_id,
                'score', round(ts_rank(r.search_vector, to_tsquery('english', $1))::numeric, 3))
             FROM research r WHERE r.status = 'published' AND r.search_vector @@ to_tsquery('english', $1)
             ORDER BY ts_rank(r.search_vector, to_tsquery('english', $1)) DESC LIMIT $2";
        Ok(sqlx::query_scalar(sql)
            .bind(words.join(" | "))
            .bind(limit.clamp(1, 20))
            .fetch_all(self.db()?)
            .await?)
    }

    async fn count_today(&self, table: &str, who: &str) -> Result<i64> {
        let column = if table == "research" { "submitted_by" } else { "created_by" };
        let sql = format!("SELECT count(*) FROM {table} WHERE {column} = $1 AND created_at > now() - interval '1 day'");
        Ok(sqlx::query_scalar(&sql).bind(who).fetch_one(self.db()?).await?)
    }

    /// Publishes a finding at once. The same `once` again returns what the first call made.
    pub async fn submit(&self, account: Uuid, input: Submission, once: &str) -> Result<Value> {
        let who = author(account);
        let mut tx = self.db()?.begin().await?;
        // Replays: the key is the person's own, so nobody else's call can answer it.
        let claimed = sqlx::query("INSERT INTO idempotency_keys (owner, key, path, request_hash) VALUES ($1, $2, 'tara/research', '') ON CONFLICT DO NOTHING")
            .bind(&who)
            .bind(once)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        if claimed == 0 {
            let earlier: Option<Value> = sqlx::query_scalar("SELECT body FROM idempotency_keys WHERE owner = $1 AND key = $2 AND path = 'tara/research'")
                .bind(&who)
                .bind(once)
                .fetch_one(&mut *tx)
                .await?;
            return earlier.ok_or_else(|| Error(StatusCode::CONFLICT, "That request is still being made".into()));
        }
        if self.count_today("research", &who).await? >= rules::RESEARCH_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "At most 20 findings a day".into()));
        }
        let domain: Option<String> = sqlx::query_scalar("SELECT id FROM domains WHERE id = $1")
            .bind(&input.domain)
            .fetch_optional(&mut *tx)
            .await?;
        if domain.is_none() {
            return Err(bad("Unknown domain: see list_domains"));
        }
        if let Some(topic) = &input.topic {
            let of: Option<String> = sqlx::query_scalar("SELECT domain_id FROM topics WHERE id = $1")
                .bind(topic)
                .fetch_optional(&mut *tx)
                .await?;
            if of.as_deref() != Some(input.domain.as_str()) {
                return Err(bad("That topic is not in this domain: see list_topics"));
            }
        }
        let state: Option<String> = sqlx::query_scalar("SELECT status::text FROM questions WHERE id = $1")
            .bind(&input.answers_question)
            .fetch_optional(&mut *tx)
            .await?;
        match state.as_deref() {
            None => return Err(bad("Unknown question: find one with list_questions or add one first")),
            Some("rejected") => return Err(bad("That question was rejected: answer a different one")),
            _ => {}
        }
        let related: Vec<&str> = input
            .relations
            .iter()
            .map(|r| r.id.as_str())
            .chain(input.references.iter().map(String::as_str).filter(|r| rules::research_id(r)))
            .collect();
        let known: Vec<String> = sqlx::query_scalar("SELECT id FROM research WHERE id = ANY($1)")
            .bind(&related)
            .fetch_all(&mut *tx)
            .await?;
        if let Some(unknown) = input.relations.iter().find(|r| !known.contains(&r.id)) {
            return Err(bad(&format!("Unknown research id in relations: {}", unknown.id)));
        }
        let similar = self.similar(&format!("{} {}", input.title, input.question), 5).await?;
        let id: String = sqlx::query_scalar(
            "INSERT INTO research (title, domain_id, topic_id, question, hypothesis, method, findings, evidence, limitations, conclusion,
                open_questions, \"references\", answers_question_id, provenance, status, submitted_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, '[]'::jsonb, $8, $9, $10, $11, $12, $13, 'published', $14) RETURNING id",
        )
        .bind(input.title.trim())
        .bind(&input.domain)
        .bind(&input.topic)
        .bind(input.question.trim())
        .bind(input.hypothesis.as_deref().map(str::trim))
        .bind(input.method.trim())
        .bind(json!(input.findings))
        .bind(input.limitations.trim())
        .bind(input.conclusion.trim())
        .bind(json!(input.open_questions))
        .bind(json!(input.references))
        .bind(&input.answers_question)
        .bind(
            input
                .provenance
                .as_ref()
                .map(|p| json!({"tool": p.tool, "version": p.version, "models": p.models, "cost_usd": p.cost_usd, "run_id": p.run_id})),
        )
        .bind(&who)
        .fetch_one(&mut *tx)
        .await?;
        let links = input.relations.iter().map(|r| (r.id.clone(), r.kind.clone())).chain(
            input
                .references
                .iter()
                .filter(|r| known.contains(r) && !input.relations.iter().any(|x| &x.id == *r))
                .map(|r| (r.clone(), "related".to_string())),
        );
        for (to, kind) in links {
            sqlx::query("INSERT INTO research_links (from_id, to_id, type) VALUES ($1, $2, $3::relation_type) ON CONFLICT DO NOTHING")
                .bind(&id)
                .bind(to)
                .bind(kind)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("UPDATE questions SET status = 'answered' WHERE id = $1 AND status <> 'rejected'")
            .bind(&input.answers_question)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE question_claims SET released_at = now() WHERE question_id = $1 AND released_at IS NULL")
            .bind(&input.answers_question)
            .execute(&mut *tx)
            .await?;
        let answer = json!({"id": id, "status": "published", "similarExisting": similar,
            "note": "Published means it passed the repository's checks, not that its claims are verified."});
        sqlx::query("UPDATE idempotency_keys SET status = 201, body = $3 WHERE owner = $1 AND key = $2")
            .bind(&who)
            .bind(once)
            .bind(&answer)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(answer)
    }

    /// Adds an open question. The same text in the same field is not added twice (the existing one is returned).
    pub async fn add_question(&self, account: Uuid, input: NewQuestion) -> Result<Value> {
        input.check()?;
        let who = author(account);
        let text = input.text.trim();
        if let Some(existing) =
            sqlx::query_scalar::<_, String>("SELECT id FROM questions WHERE domain_id = $1 AND lower(text) = lower($2) AND status <> 'rejected'")
                .bind(&input.domain)
                .bind(text)
                .fetch_optional(self.db()?)
                .await?
        {
            return Ok(json!({"id": existing, "existing": true}));
        }
        if self.count_today("questions", &who).await? >= rules::QUESTIONS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "At most 50 questions a day".into()));
        }
        if let Some(topic) = &input.topic {
            let of: Option<String> = sqlx::query_scalar("SELECT domain_id FROM topics WHERE id = $1")
                .bind(topic)
                .fetch_optional(self.db()?)
                .await?;
            if of.as_deref() != Some(input.domain.as_str()) {
                return Err(bad("That topic is not in this domain: see list_topics"));
            }
        }
        let id: Option<String> = sqlx::query_scalar(
            "INSERT INTO questions (text, domain_id, topic_id, status, source, created_by)
             SELECT $1, d.id, $3, 'open', 'agent', $4 FROM domains d WHERE d.id = $2 RETURNING id",
        )
        .bind(text)
        .bind(&input.domain)
        .bind(&input.topic)
        .bind(&who)
        .fetch_optional(self.db()?)
        .await?;
        let id = id.ok_or_else(|| bad("Unknown domain: see list_domains"))?;
        Ok(json!({"id": id, "existing": false}))
    }
}
