-- Spaces: a place that holds files and pages, behind a door its owner sets. Archived, never deleted.
CREATE TABLE core.space (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES core.account(id),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 300),
    welcome text NOT NULL DEFAULT '' CHECK (char_length(welcome) <= 2000),
    door text NOT NULL DEFAULT 'private' CHECK (door IN ('private', 'link', 'members', 'public')),
    -- The secret part of a share link. A new one ends the old link.
    link_key uuid NOT NULL,
    -- Visitor uploads. Only people the owner invited, until uploads from anyone can be scanned.
    uploads_from text NOT NULL DEFAULT 'nobody' CHECK (uploads_from IN ('nobody', 'invited')),
    uploads_seen_by text NOT NULL DEFAULT 'owner' CHECK (uploads_seen_by IN ('owner', 'everyone')),
    uploads_approval boolean NOT NULL DEFAULT true,
    uploads_limit bigint NOT NULL DEFAULT 104857600 CHECK (uploads_limit >= 0),
    uploads_limit_each bigint NOT NULL DEFAULT 20971520 CHECK (uploads_limit_each >= 0),
    actions jsonb NOT NULL DEFAULT '[]',
    -- The tool call that made it, so running the call again makes nothing.
    once text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
CREATE INDEX space_owner_idx ON core.space (owner_id, updated_at DESC);
CREATE INDEX space_public_idx ON core.space (updated_at DESC) WHERE door = 'public' AND archived_at IS NULL;

-- Invitations by email: they count once someone signs in with that address, verified.
CREATE TABLE core.space_member (
    id uuid PRIMARY KEY,
    space_id uuid NOT NULL REFERENCES core.space(id),
    email text NOT NULL CHECK (email = lower(email) AND char_length(email) <= 254),
    can_upload boolean NOT NULL DEFAULT false,
    added_at timestamptz NOT NULL DEFAULT now(),
    removed_at timestamptz,
    UNIQUE (space_id, email)
);
CREATE INDEX space_member_email_idx ON core.space_member (email) WHERE removed_at IS NULL;

CREATE TABLE core.space_file (
    id uuid PRIMARY KEY,
    space_id uuid NOT NULL REFERENCES core.space(id),
    uploader_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    content_type text NOT NULL,
    size bigint NOT NULL CHECK (size >= 0),
    state text NOT NULL CHECK (state IN ('storing', 'waiting', 'shown', 'hidden', 'removed')),
    -- Fixed when uploaded: changing the setting later never shows more than the uploader was told.
    audience text NOT NULL CHECK (audience IN ('owner', 'everyone')),
    removed_by uuid,
    once text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX space_file_space_idx ON core.space_file (space_id, created_at DESC, id DESC);

CREATE TABLE core.space_report (
    file_id uuid NOT NULL REFERENCES core.space_file(id),
    reporter_id uuid NOT NULL REFERENCES core.account(id),
    reason text NOT NULL CHECK (char_length(reason) <= 300),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (file_id, reporter_id)
);

ALTER TABLE core.space ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.space_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.space_file ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.space_report ENABLE ROW LEVEL SECURITY;
