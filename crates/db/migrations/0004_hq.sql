-- A role is a named set of permissions. The permissions themselves are fixed in code.
CREATE TABLE core.role (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    permissions text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
CREATE UNIQUE INDEX role_name_idx ON core.role (lower(name)) WHERE archived_at IS NULL;
INSERT INTO core.role (name, permissions) VALUES
    ('Finance', '{accounts.see,credit.add,audit.money}'),
    ('Support', '{accounts.see,accounts.disable}'),
    ('Operations', '{traffic.see}');

-- Staff are apart from customer accounts. A row is keyed by email until the person first signs in to HQ,
-- and from then on only that user id may use it. An owner has every permission.
CREATE TABLE core.staff (
    email text PRIMARY KEY CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
    owner boolean NOT NULL DEFAULT false,
    roles uuid[] NOT NULL DEFAULT '{}',
    user_id uuid UNIQUE,
    active boolean NOT NULL DEFAULT true,
    -- Only sessions created after this count, so removing someone ends their sessions for good.
    sessions_after timestamptz NOT NULL DEFAULT '-infinity',
    created_at timestamptz NOT NULL DEFAULT now()
);

-- A one-time link for registering a passkey. The auth service reads this table and never writes it.
CREATE TABLE core.hq_invite (
    token_hash text PRIMARY KEY,
    email text NOT NULL REFERENCES core.staff(email),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

CREATE TABLE core.audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    actor_id uuid,
    actor_email text NOT NULL,
    role text NOT NULL,
    category text NOT NULL CHECK (category IN ('money', 'access', 'settings')),
    action text NOT NULL,
    target text NOT NULL,
    before jsonb,
    after jsonb,
    reason text NOT NULL,
    request_id text,
    address text
);
CREATE INDEX audit_actor_idx ON core.audit (actor_id, action, at DESC);

CREATE FUNCTION core.audit_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'core.audit is append-only';
END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON core.audit
    FOR EACH ROW EXECUTE FUNCTION core.audit_is_append_only();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON core.audit
    FOR EACH STATEMENT EXECUTE FUNCTION core.audit_is_append_only();

-- Staff live in core.staff; an account is never an admin.
UPDATE core.account SET role = 'member' WHERE role = 'admin';
ALTER TABLE core.account DROP CONSTRAINT account_role_check;
ALTER TABLE core.account ADD CONSTRAINT account_role_check CHECK (role IN ('member', 'distributor'));

ALTER TABLE core.role ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.hq_invite ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit ENABLE ROW LEVEL SECURITY;
