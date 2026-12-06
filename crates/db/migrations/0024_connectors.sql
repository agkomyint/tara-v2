-- Connectors: a member's own sign-ins to outside services (GitHub, Vercel, ...), whose MCP servers Tara then calls
-- for them. Tokens are sealed with CONNECTORS_KEY before they are stored.

-- What we registered at a service's sign-in server (dynamic client registration), so we register once.
CREATE TABLE core.connector_client (
    connector text NOT NULL,
    redirect_uri text NOT NULL,
    client_id text NOT NULL,
    client_secret text,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (connector, redirect_uri)
);

-- A sign-in that has started and not come back yet. Ten minutes at most.
CREATE TABLE core.connector_flow (
    state text PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    connector text NOT NULL,
    verifier text NOT NULL,
    redirect_uri text NOT NULL,
    return_to text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.connector_token (
    account_id uuid NOT NULL REFERENCES core.account(id),
    connector text NOT NULL,
    -- 'oauth' or 'token' (pasted by the member).
    kind text NOT NULL,
    access_token bytea NOT NULL,
    refresh_token bytea,
    expires_at timestamptz,
    scope text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, connector)
);

ALTER TABLE core.connector_client ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.connector_flow ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.connector_token ENABLE ROW LEVEL SECURITY;
