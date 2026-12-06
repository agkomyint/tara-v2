-- A sandbox can sleep: `paused` has been settled and costs nothing here while the provider keeps it; `resumed` is a
-- paused one that woke as a new sandbox row.
ALTER TABLE core.sandbox DROP CONSTRAINT sandbox_status_check;
ALTER TABLE core.sandbox ADD CONSTRAINT sandbox_status_check
    CHECK (status IN ('starting', 'running', 'stopped', 'failed', 'paused', 'resumed'));

-- Code projects: work Tara and the person come back to, on a machine of the size they chose. Where the files live
-- between sessions is their choice too: a snapshot in our storage, a GitHub repository, or the machine paused.
CREATE TABLE core.code_project (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    size text NOT NULL CHECK (size IN ('small', 'medium', 'large')),
    home text NOT NULL CHECK (home IN ('snapshot', 'github', 'pause')),
    -- `owner/name` on GitHub, for that home only.
    repo text CHECK (char_length(repo) <= 200),
    branch text CHECK (char_length(branch) <= 100),
    -- The machine it runs on now, or sleeps on when its home is `pause`.
    sandbox_id uuid REFERENCES core.sandbox(id),
    -- Bytes of the last snapshot, packed.
    snapshot_bytes bigint,
    saved_at timestamptz,
    -- The tool call that made it, so running the call again makes nothing twice.
    once text CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz,
    CHECK ((home = 'github') = (repo IS NOT NULL)),
    UNIQUE (account_id, once)
);
CREATE INDEX code_project_account_idx ON core.code_project (account_id, updated_at DESC);
ALTER TABLE core.code_project ENABLE ROW LEVEL SECURITY;

-- A reply can use the person's own computer when the app that sent it (the CLI) says which folder; each call there
-- waits like a question until that app runs it and sends back what came of it.
ALTER TABLE core.turn ADD COLUMN device jsonb;
ALTER TABLE core.ask DROP CONSTRAINT ask_kind_check;
ALTER TABLE core.ask ADD CONSTRAINT ask_kind_check CHECK (kind IN ('question', 'approval', 'device'));
