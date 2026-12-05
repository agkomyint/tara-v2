-- Servers: Lightsail machines a person rents from Tara in prepaid terms of 30 days, paid from added credit.
CREATE TABLE core.server (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    plan text NOT NULL,
    bundle_id text NOT NULL,
    image text NOT NULL,
    region text NOT NULL,
    -- Its name at the provider. Tara only ever acts on the names in this table.
    instance_name text NOT NULL UNIQUE,
    ssh_user text NOT NULL,
    -- The key itself is not kept: it goes to the new machine and nowhere else.
    ssh_key_fingerprint text NOT NULL,
    status text NOT NULL CHECK (status IN ('provisioning', 'active', 'suspended', 'deleting', 'deleted', 'failed')),
    power text,
    public_ip text,
    -- Wallet units: 1000 = $1. What each term costs, fixed when the server was bought.
    price bigint NOT NULL CHECK (price > 0),
    auto_renew boolean NOT NULL DEFAULT true,
    terms_paid integer NOT NULL DEFAULT 1 CHECK (terms_paid >= 1),
    -- The request that bought it, so running the request again buys nothing twice.
    once text NOT NULL CHECK (char_length(once) <= 200),
    expires_at timestamptz NOT NULL,
    suspended_at timestamptz,
    deleted_at timestamptz,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
CREATE INDEX server_account_idx ON core.server (account_id, created_at DESC);
CREATE INDEX server_due_idx ON core.server (status, expires_at) WHERE status IN ('active', 'suspended', 'deleting');
ALTER TABLE core.server ENABLE ROW LEVEL SECURITY;
