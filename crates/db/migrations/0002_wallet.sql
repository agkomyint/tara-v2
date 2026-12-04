-- Amounts are integer units: 1000 units = $1.
CREATE TABLE core.wallet (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    paid bigint NOT NULL DEFAULT 0 CHECK (paid >= 0),
    -- Free credit spent in the 7-day window that began at `free_since`.
    free_used bigint NOT NULL DEFAULT 0 CHECK (free_used >= 0),
    free_since timestamptz
);

-- One row per thing that moves credit. The key makes a repeated request count once.
CREATE TABLE core.operation (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 150),
    kind text NOT NULL,
    status text NOT NULL CHECK (status IN ('held', 'charged', 'refunded', 'granted')),
    free_held bigint NOT NULL DEFAULT 0 CHECK (free_held >= 0),
    paid_held bigint NOT NULL DEFAULT 0 CHECK (paid_held >= 0),
    charged bigint NOT NULL DEFAULT 0 CHECK (charged >= 0),
    -- The free window the hold came from; a refund into a later window is dropped.
    free_since timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, idempotency_key)
);
CREATE INDEX operation_held_idx ON core.operation (created_at) WHERE status = 'held';

CREATE TABLE core.ledger (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operation_id uuid NOT NULL REFERENCES core.operation(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    pool text NOT NULL CHECK (pool IN ('free', 'paid')),
    delta bigint NOT NULL CHECK (delta <> 0),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_account_idx ON core.ledger (account_id, id);

CREATE FUNCTION core.ledger_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'core.ledger is append-only';
END $$;
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON core.ledger
    FOR EACH ROW EXECUTE FUNCTION core.ledger_is_append_only();

ALTER TABLE core.wallet ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.operation ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ledger ENABLE ROW LEVEL SECURITY;
