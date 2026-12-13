-- Interpreter: a member's own interpreting projects (a conversation or a talk) and the pieces in them. Each piece is
-- what a model heard or read: the language, the words, the translation and who spoke. Audio is not kept. Only the
-- owner reads or changes either; nothing is deleted, a project is archived.
CREATE TABLE core.interp_project (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    pair text NOT NULL CHECK (pair IN ('th-en', 'th-my', 'en-my', 'my')),
    archived boolean NOT NULL DEFAULT false,
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
CREATE INDEX interp_project_owner_idx ON core.interp_project (account_id, archived, updated_at DESC);
ALTER TABLE core.interp_project ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.interp_piece (
    id uuid PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES core.interp_project(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    source text NOT NULL CHECK (source IN ('audio', 'text')),
    language text NOT NULL CHECK (language IN ('th', 'en', 'my', 'none')),
    transcript text NOT NULL CHECK (char_length(transcript) <= 20000),
    translation text NOT NULL CHECK (char_length(translation) <= 20000),
    turns jsonb NOT NULL DEFAULT '[]'::jsonb,
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
CREATE INDEX interp_piece_project_idx ON core.interp_piece (project_id, created_at);
CREATE INDEX interp_piece_day_idx ON core.interp_piece (account_id, created_at);
ALTER TABLE core.interp_piece ENABLE ROW LEVEL SECURITY;
