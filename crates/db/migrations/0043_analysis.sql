-- Tarafold runs: a CSV of a person's own (kept in `core.file`), the settings, and the equations found. Credit is held
-- when a run is queued and settled on the seconds it used (`crates/tarafold`).
CREATE TABLE core.analysis (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    dataset text NOT NULL,
    settings jsonb NOT NULL,
    status text NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed')),
    operation_id uuid,
    once text NOT NULL,
    seconds integer,
    charged bigint,
    report jsonb,
    html text,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    UNIQUE (account_id, once)
);
CREATE INDEX analysis_queue_idx ON core.analysis (created_at) WHERE status IN ('queued', 'running');
CREATE INDEX analysis_account_idx ON core.analysis (account_id, created_at DESC);
ALTER TABLE core.analysis ENABLE ROW LEVEL SECURITY;
