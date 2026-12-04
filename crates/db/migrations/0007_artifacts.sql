-- Artifacts: small React projects a person or Tara builds. Archived, never deleted; every change is a new version.
CREATE TABLE core.artifact (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
    version integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
CREATE INDEX artifact_account_idx ON core.artifact (account_id, updated_at DESC);

-- `files` maps a path to its source. A version is never changed.
CREATE TABLE core.artifact_version (
    artifact_id uuid NOT NULL REFERENCES core.artifact(id),
    number integer NOT NULL,
    files jsonb NOT NULL,
    note text NOT NULL,
    made_by text NOT NULL CHECK (made_by IN ('user', 'tara')),
    -- The tool call that saved it, so running the call again saves nothing.
    once text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (artifact_id, number)
);

ALTER TABLE core.artifact ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.artifact_version ENABLE ROW LEVEL SECURITY;
