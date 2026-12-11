-- A person's own files: text kept by Tara so they can be read and edited with no machine running. A file hangs off a
-- root (a code project is one), which is only an id here; whoever owns the root checks access (`crates/files`).
CREATE TABLE core.file (
    account_id uuid NOT NULL REFERENCES core.account(id),
    root_id uuid NOT NULL,
    path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 200),
    content text NOT NULL,
    bytes integer NOT NULL CHECK (bytes >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (root_id, path)
);
CREATE INDEX file_account_idx ON core.file (account_id);
ALTER TABLE core.file ENABLE ROW LEVEL SECURITY;
