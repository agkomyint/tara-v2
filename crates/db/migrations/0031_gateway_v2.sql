-- v2: TaraSpace (control-plane) vs TaraGateway (data-plane).
-- `gateway` replaces `models` (all built endpoints). `taraspace` becomes the visible control-plane key.
-- `internal` replaces the hidden built-in `taraspace` key (same row, new name). Old values stay readable
-- for one release so blue-green deploys keep working; new code writes only the new names.
ALTER TABLE core.api_key ADD COLUMN IF NOT EXISTS scopes text[] NOT NULL DEFAULT '{}';
ALTER TABLE core.api_key ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE core.api_key ADD COLUMN IF NOT EXISTS last_used_at timestamptz;
ALTER TABLE core.api_key ADD COLUMN IF NOT EXISTS created_by_key uuid REFERENCES core.api_key(id);

-- New writes use these three. Old rows keep working via aliases in code.
-- gateway: data-plane (models, chat, embeddings, search, images, speech, apps using platform_caller)
-- taraspace: control-plane (wallet, key management) + data-plane for compat
-- internal: hidden service key, service-header only, never listed as manageable
UPDATE core.api_key SET kind = 'internal' WHERE kind = 'taraspace' AND name = 'Taraspace (built in)' AND revoked_at IS NULL;
-- Back-compat: keep 'models' and 'platform' rows as-is; code treats models=>gateway, platform=>taraspace.

DROP INDEX IF EXISTS api_key_one_builtin;
CREATE UNIQUE INDEX IF NOT EXISTS api_key_one_internal ON core.api_key (account_id) WHERE kind = 'internal' AND revoked_at IS NULL;

ALTER TABLE core.api_key ENABLE ROW LEVEL SECURITY;
