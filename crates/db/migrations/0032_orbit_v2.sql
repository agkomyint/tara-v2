-- Orbit v2: personal cloud OS. Desks follow the account, tiles can be native,
-- saved connector instances or saved workflows. No secrets here: tokens stay sealed elsewhere.
CREATE TABLE core.orbit_desk (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    view jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, name)
);
CREATE INDEX orbit_desk_owner ON core.orbit_desk (account_id, updated_at DESC);

CREATE TABLE core.orbit_item (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    kind text NOT NULL CHECK (kind IN ('native', 'connector', 'workflow')),
    provider text,
    connection_ref text,
    config jsonb NOT NULL DEFAULT '{}',
    scopes text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz
);
CREATE INDEX orbit_item_owner ON core.orbit_item (account_id, created_at DESC);

CREATE TABLE core.orbit_workflow (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    steps jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, name)
);
CREATE INDEX orbit_workflow_owner ON core.orbit_workflow (account_id, updated_at DESC);

ALTER TABLE core.orbit_desk ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.orbit_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.orbit_workflow ENABLE ROW LEVEL SECURITY;
