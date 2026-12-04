-- People as the core knows them. The id is the auth service's user id; there is no foreign key, because the two
-- services migrate separately and money records must outlive a deleted sign-in.
CREATE TABLE core.account (
    id uuid PRIMARY KEY,
    role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'distributor', 'admin')),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.api_key (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    prefix text NOT NULL,
    token_hash text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz
);
CREATE INDEX api_key_account_idx ON core.api_key (account_id);

ALTER TABLE core.account ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.api_key ENABLE ROW LEVEL SECURITY;
