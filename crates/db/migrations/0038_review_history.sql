-- Reviews audit trail: every edit keeps the version it replaced.
-- Only the writer (and later staff) reads these; everyone else sees an `edited` flag.
CREATE TABLE core.review_history (
    id uuid PRIMARY KEY,
    review_id uuid NOT NULL REFERENCES core.review(id),
    author_id uuid NOT NULL REFERENCES core.account(id),
    kind text NOT NULL,
    item_name text NOT NULL,
    place text,
    item text NOT NULL,
    entity_id uuid REFERENCES core.entity(id),
    title text NOT NULL,
    body text NOT NULL,
    stars smallint NOT NULL,
    pros text[] NOT NULL DEFAULT '{}',
    cons text[] NOT NULL DEFAULT '{}',
    price_hundredths bigint,
    price_currency text,
    context jsonb NOT NULL DEFAULT '{}',
    recommendation text,
    dimensions jsonb NOT NULL DEFAULT '[]',
    experience_date date,
    anonymous boolean NOT NULL DEFAULT false,
    status text NOT NULL,
    edited_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_history_review_idx ON core.review_history (review_id, edited_at DESC);
ALTER TABLE core.review_history ENABLE ROW LEVEL SECURITY;
