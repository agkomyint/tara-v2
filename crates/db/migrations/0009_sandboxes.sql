-- A hold for work that is meant to run long says until when it may stay open; others get the usual 30 minutes.
ALTER TABLE core.operation ADD COLUMN held_until timestamptz;

-- Sandboxes: short-lived Linux machines at a sandbox provider, billed per second. Credit for the whole lifetime
-- is held when one starts; what it really ran is settled when it stops, and the rest goes back.
CREATE TABLE core.sandbox (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    provider text NOT NULL,
    -- The provider's own name for the machine and the domain its ports answer on.
    provider_id text,
    domain text,
    cpu_count integer NOT NULL CHECK (cpu_count > 0),
    memory_mb integer NOT NULL CHECK (memory_mb > 0),
    -- Millionths of a dollar.
    rate bigint NOT NULL CHECK (rate > 0),
    -- Wallet units: 1000 = $1. `charged` stays empty until the money is settled.
    reserved bigint NOT NULL CHECK (reserved > 0),
    charged bigint CHECK (charged >= 0),
    operation_id uuid REFERENCES core.operation(id),
    status text NOT NULL CHECK (status IN ('starting', 'running', 'stopped', 'failed')),
    source text NOT NULL CHECK (source IN ('app', 'key', 'chat')),
    -- The tool call that started it, so running the call again starts nothing twice.
    once text CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    expires_at timestamptz,
    ended_at timestamptz,
    UNIQUE (account_id, once)
);
CREATE INDEX sandbox_account_idx ON core.sandbox (account_id, created_at DESC);
CREATE INDEX sandbox_open_idx ON core.sandbox (status, expires_at) WHERE charged IS NULL;
ALTER TABLE core.sandbox ENABLE ROW LEVEL SECURITY;
