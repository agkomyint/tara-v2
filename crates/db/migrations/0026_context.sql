-- Auto context (`crates/chat/src/context.rs`). When what a reply has done no longer fits what is sent to the model,
-- the earlier part is summarised by the model and the summary is kept here, so the next step and a copy that takes
-- the turn over after a crash reuse it instead of writing it again.
-- turn.digest: {"upto": n, "text": "..."}: the first n messages of the turn (after its task) are summarised in text.
ALTER TABLE core.turn ADD COLUMN digest jsonb;
-- chat.digest: {"upto": seq, "text": "..."}: every main turn up to seq is summarised in text.
ALTER TABLE core.chat ADD COLUMN digest jsonb;
