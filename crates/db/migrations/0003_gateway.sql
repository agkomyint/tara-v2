-- One row per model request a person made.
CREATE TABLE core.generation (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    source text NOT NULL,
    model text NOT NULL,
    provider text,
    upstream_model text,
    status integer NOT NULL,
    latency_ms bigint NOT NULL,
    ttfb_ms bigint,
    attempts integer NOT NULL,
    streamed boolean NOT NULL,
    error text,
    provider_request_id text,
    input_tokens bigint,
    output_tokens bigint,
    reasoning_tokens bigint,
    cost bigint,
    finish_reason text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX generation_account_idx ON core.generation (account_id, created_at DESC);
CREATE INDEX generation_time_idx ON core.generation (created_at DESC);

-- One row per provider tried for a request, so a fallback can be seen.
CREATE TABLE core.attempt (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    generation_id uuid NOT NULL,
    attempt integer NOT NULL,
    provider text NOT NULL,
    upstream_model text NOT NULL,
    status integer NOT NULL,
    ttfb_ms bigint NOT NULL,
    error text,
    provider_request_id text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attempt_generation_idx ON core.attempt (generation_id);

ALTER TABLE core.generation ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.attempt ENABLE ROW LEVEL SECURITY;
