-- Projects: a directory of things members made, each a link with a title, a summary and tags that Tara helped write.
-- A project is live the moment it is saved. Nothing is deleted: the owner archives, and enough reports hide it.
CREATE TABLE core.project (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    -- Where the link leads after its redirects, so one address is listed once.
    url text NOT NULL UNIQUE CHECK (char_length(url) BETWEEN 12 AND 300),
    title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 60),
    summary text NOT NULL CHECK (char_length(summary) BETWEEN 30 AND 200),
    tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) BETWEEN 1 AND 5),
    status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'archived', 'hidden')),
    featured boolean NOT NULL DEFAULT false,
    once text NOT NULL CHECK (char_length(once) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
CREATE INDEX project_shown ON core.project (featured DESC, created_at DESC) WHERE status = 'live';
CREATE INDEX project_owner ON core.project (account_id, created_at DESC);
ALTER TABLE core.project ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.project_report (
    project_id uuid NOT NULL REFERENCES core.project(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 300),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, account_id)
);
ALTER TABLE core.project_report ENABLE ROW LEVEL SECURITY;

-- Each look at an outside page is counted, so the core cannot be used to hammer other people's sites.
CREATE TABLE core.project_check (
    id bigserial PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_check_recent ON core.project_check (account_id, created_at DESC);
ALTER TABLE core.project_check ENABLE ROW LEVEL SECURITY;
