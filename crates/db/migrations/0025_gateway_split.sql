-- Taraspace calls Tara Gateway with an API key like anyone else.
-- `kind`: 'models' (models and infra, made by the person), 'platform' (all of Taraspace, later), or 'taraspace': the
-- built-in key, one per person, never shown, never revoked by them, accepted only with Taraspace's service secret.
ALTER TABLE core.api_key ADD COLUMN kind text NOT NULL DEFAULT 'models';
-- Only the built-in key keeps its secret, sealed, so the server can use it.
ALTER TABLE core.api_key ADD COLUMN sealed bytea;
CREATE UNIQUE INDEX api_key_one_builtin ON core.api_key (account_id) WHERE kind = 'taraspace' AND revoked_at IS NULL;

-- A person who sends chat to another OpenAI-compatible gateway (OpenAI, OpenRouter, Anthropic, ...) instead of Tara's.
CREATE TABLE core.model_gateway (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    preset text NOT NULL,
    base_url text NOT NULL,
    api_key bytea NOT NULL,
    model text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.model_gateway ENABLE ROW LEVEL SECURITY;
