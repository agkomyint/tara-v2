-- Reviews V2 Phase 2: drafts are first-class and private.
-- Anything may be empty while drafting; publishing validates the full review.
CREATE TABLE core.review_draft (
    id uuid PRIMARY KEY,
    author_id uuid NOT NULL REFERENCES core.account(id),
    entity_id uuid REFERENCES core.entity(id),
    kind text CHECK (kind ~ '^[a-z0-9-]{1,30}$'),
    item_name text CHECK (char_length(item_name) BETWEEN 1 AND 120),
    place text CHECK (char_length(place) BETWEEN 1 AND 120),
    title text CHECK (char_length(title) BETWEEN 1 AND 120),
    body text CHECK (char_length(body) BETWEEN 1 AND 4000),
    stars smallint CHECK (stars BETWEEN 1 AND 5),
    pros text[] NOT NULL DEFAULT '{}',
    cons text[] NOT NULL DEFAULT '{}',
    price_hundredths bigint CHECK (price_hundredths > 0),
    price_currency text CHECK (price_currency ~ '^[A-Z]{3}$'),
    anonymous boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_draft_author_idx ON core.review_draft (author_id, updated_at DESC);
ALTER TABLE core.review_draft ENABLE ROW LEVEL SECURITY;
