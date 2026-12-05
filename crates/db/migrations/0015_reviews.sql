-- Reviews: what members wrote about hotels, food, products and so on. Nothing is deleted: the writer takes a review
-- down (archived), and enough reports hide it.
CREATE TABLE core.review (
    id uuid PRIMARY KEY,
    author_id uuid NOT NULL REFERENCES core.account(id),
    kind text NOT NULL CHECK (kind IN ('hotel', 'food', 'product', 'place', 'service', 'app', 'other')),
    item_name text NOT NULL CHECK (char_length(item_name) BETWEEN 1 AND 120),
    place text CHECK (char_length(place) BETWEEN 1 AND 120),
    -- Every review of the same thing shares it: kind, name and place.
    item text NOT NULL CHECK (char_length(item) BETWEEN 1 AND 120),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
    pros text[] NOT NULL DEFAULT '{}',
    cons text[] NOT NULL DEFAULT '{}',
    -- What the writer says they paid, in hundredths. Not credit.
    price_hundredths bigint CHECK (price_hundredths > 0),
    price_currency text CHECK (price_currency ~ '^[A-Z]{3}$'),
    anonymous boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'hidden', 'archived')),
    -- Reports from before this no longer count.
    reports_cleared_at timestamptz,
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((price_hundredths IS NULL) = (price_currency IS NULL)),
    UNIQUE (author_id, once)
);
CREATE INDEX review_item_idx ON core.review (item, created_at DESC);
CREATE INDEX review_recent_idx ON core.review (status, created_at DESC);
CREATE INDEX review_author_idx ON core.review (author_id, created_at DESC);
ALTER TABLE core.review ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.review_report (
    review_id uuid NOT NULL REFERENCES core.review(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (review_id, account_id)
);
CREATE INDEX review_report_account_idx ON core.review_report (account_id, created_at);
ALTER TABLE core.review_report ENABLE ROW LEVEL SECURITY;
