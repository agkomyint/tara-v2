-- Promotions: credit HQ offers every member, such as a launch credit. A member claims it once and it becomes
-- ordinary paid credit (`tara_wallet::grant_in`, key `promo:{id}`). When `credit_ends_at` passes, what is left
-- of it is taken back (`tara_wallet::take_back_in`); spending counts against the promotion first, so a member's
-- own credit is never taken. The code before this release never reads these tables.
CREATE TABLE core.promotion (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    -- What members see.
    message text NOT NULL DEFAULT '' CHECK (char_length(message) <= 300),
    -- Units per member, 1,000 to the dollar. The cap is also `tara_promotions::MAX_AMOUNT`.
    amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000),
    starts_at timestamptz NOT NULL,
    -- The last moment to claim.
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    -- When unspent credit is taken back; none keeps it.
    credit_ends_at timestamptz CHECK (credit_ends_at IS NULL OR credit_ends_at >= ends_at),
    -- The budget: no more members than this may claim.
    max_claims integer NOT NULL CHECK (max_claims BETWEEN 1 AND 1000000),
    claims integer NOT NULL DEFAULT 0 CHECK (claims >= 0 AND claims <= max_claims),
    paused boolean NOT NULL DEFAULT false,
    -- Ended early by staff: no more claims. Credit already given stays until `credit_ends_at`.
    ended_at timestamptz,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.promotion_claim (
    promotion_id uuid NOT NULL REFERENCES core.promotion(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    amount bigint NOT NULL CHECK (amount > 0),
    claimed_at timestamptz NOT NULL DEFAULT now(),
    -- When what was left of it was taken back, and how much.
    expired_at timestamptz,
    taken_back bigint CHECK (taken_back >= 0),
    PRIMARY KEY (promotion_id, account_id)
);
CREATE INDEX promotion_claim_open_idx ON core.promotion_claim (promotion_id) WHERE expired_at IS NULL;
CREATE INDEX promotion_claim_account_idx ON core.promotion_claim (account_id);

ALTER TABLE core.promotion ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.promotion_claim ENABLE ROW LEVEL SECURITY;
