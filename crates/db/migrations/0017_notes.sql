-- Notes: a person's own writing, and what Tara writes for them such as a research report. Only the owner reads or
-- changes one. Nothing is deleted: a note is archived and can be brought back.
CREATE TABLE core.note (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    body text NOT NULL CHECK (char_length(body) <= 40000),
    archived boolean NOT NULL DEFAULT false,
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
CREATE INDEX note_owner_idx ON core.note (account_id, archived, updated_at DESC);
ALTER TABLE core.note ENABLE ROW LEVEL SECURITY;
