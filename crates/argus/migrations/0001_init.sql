-- ARGUS keeps its own database (ARGUS_DATABASE_URL), apart from Tara's. Its tables live in the `argus` schema.
-- `account` is a Tara account id; nothing here joins to Tara's own tables.

CREATE TABLE argus.project (
    id uuid PRIMARY KEY,
    account uuid NOT NULL,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    -- How sure a reading must be (0 to 100) before it raises an alert.
    alert_at smallint NOT NULL DEFAULT 60 CHECK (alert_at BETWEEN 0 AND 100),
    archived boolean NOT NULL DEFAULT false,
    -- The request that made it, so a retry makes nothing twice.
    once text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account, once)
);
CREATE INDEX project_account ON argus.project (account, archived, updated_at DESC);

-- A picture a member uploaded; it is also the job that reads it. The bytes are at `argus/{account}/{id}` in storage.
CREATE TABLE argus.upload (
    id uuid PRIMARY KEY,
    project uuid NOT NULL REFERENCES argus.project (id),
    account uuid NOT NULL,
    name text NOT NULL,
    content_type text NOT NULL,
    size bigint NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'reading', 'done', 'failed')),
    attempts smallint NOT NULL DEFAULT 0,
    summary text NOT NULL DEFAULT '',
    error text,
    -- What the reading cost, in credit units, as the gateway reported it.
    started_at timestamptz,
    done_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX upload_project ON argus.upload (project, created_at DESC);
CREATE INDEX upload_queued ON argus.upload (created_at) WHERE status = 'queued';
CREATE INDEX upload_account_day ON argus.upload (account, created_at);

-- One thing the model saw in a picture.
CREATE TABLE argus.observation (
    id uuid PRIMARY KEY,
    upload uuid NOT NULL REFERENCES argus.upload (id),
    project uuid NOT NULL REFERENCES argus.project (id),
    account uuid NOT NULL,
    label text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('object', 'defect')),
    confidence smallint NOT NULL CHECK (confidence BETWEEN 0 AND 100),
    description text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX observation_project ON argus.observation (project, created_at DESC);
CREATE INDEX observation_upload ON argus.observation (upload);

-- A defect sure enough to need a person to look. Nothing is acted on until someone reviews it.
CREATE TABLE argus.alert (
    id uuid PRIMARY KEY,
    project uuid NOT NULL REFERENCES argus.project (id),
    upload uuid NOT NULL REFERENCES argus.upload (id),
    observation uuid NOT NULL REFERENCES argus.observation (id),
    account uuid NOT NULL,
    title text NOT NULL,
    severity text NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
    note text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_at timestamptz
);
CREATE INDEX alert_project ON argus.alert (project, status, created_at DESC);
CREATE INDEX alert_account ON argus.alert (account, status, created_at DESC);

ALTER TABLE argus.project ENABLE ROW LEVEL SECURITY;
ALTER TABLE argus.upload ENABLE ROW LEVEL SECURITY;
ALTER TABLE argus.observation ENABLE ROW LEVEL SECURITY;
ALTER TABLE argus.alert ENABLE ROW LEVEL SECURITY;
