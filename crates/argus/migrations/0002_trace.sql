-- Every step ARGUS took on a picture: a model call or a code step. Times, counts and short names only; never the
-- picture, and never the model's whole answer.
CREATE TABLE argus.trace (
    id uuid PRIMARY KEY,
    project uuid NOT NULL REFERENCES argus.project (id),
    upload uuid REFERENCES argus.upload (id),
    account uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('model', 'code', 'tool')),
    name text NOT NULL,
    model text,
    ok boolean NOT NULL,
    ms integer NOT NULL,
    tokens_in integer,
    tokens_out integer,
    wrote integer NOT NULL DEFAULT 0,
    error text,
    -- When the step started.
    at timestamptz NOT NULL
);
CREATE INDEX trace_project ON argus.trace (project, at DESC);
ALTER TABLE argus.trace ENABLE ROW LEVEL SECURITY;
