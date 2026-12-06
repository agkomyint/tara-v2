-- The vault: a member's API keys, passwords, tokens and SSH keys, which Tara uses for them by name and never reads.
-- Each version's value is sealed with its own data key, and the data key with the core's master key (SECRETS_KEY
-- now, AWS KMS later), so the database alone opens nothing. Nothing is deleted: a change is a new version.
CREATE TABLE core.secret (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    -- How Tara names it: {{secret.NAME}}.
    name text NOT NULL CHECK (name ~ '^[A-Z][A-Z0-9_]{0,63}$'),
    kind text NOT NULL CHECK (kind IN ('api_key', 'password', 'token', 'ssh_key', 'other')),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
    -- The public half of an SSH key, which anyone may see.
    public_key text CHECK (char_length(public_key) <= 2000),
    -- Off: only the member can use it, by revealing it.
    tara_may_use boolean NOT NULL DEFAULT true,
    version int NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    used_at timestamptz,
    archived_at timestamptz
);
CREATE UNIQUE INDEX secret_name ON core.secret (account_id, name) WHERE archived_at IS NULL;
ALTER TABLE core.secret ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.secret_version (
    secret_id uuid NOT NULL REFERENCES core.secret(id),
    version int NOT NULL,
    -- This version's data key, sealed with the master key.
    data_key bytea NOT NULL,
    -- The value, sealed with the data key.
    value bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (secret_id, version)
);
ALTER TABLE core.secret_version ENABLE ROW LEVEL SECURITY;

-- Who did what with a secret, and when. Never its value. Append-only.
CREATE TABLE core.secret_event (
    id bigserial PRIMARY KEY,
    secret_id uuid NOT NULL REFERENCES core.secret(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    action text NOT NULL CHECK (action IN ('set', 'generate', 'reveal', 'use', 'change', 'archive', 'restore')),
    by text NOT NULL CHECK (by IN ('person', 'tara')),
    -- The tool that used it.
    tool text CHECK (char_length(tool) <= 100),
    at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX secret_event_secret ON core.secret_event (secret_id, at DESC);
ALTER TABLE core.secret_event ENABLE ROW LEVEL SECURITY;
