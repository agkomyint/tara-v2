-- How long each part of a reply took, seen from the core (one row per run of a turn), from the stream that carried
-- it (one row per connection) and from the app that showed it. Times only: never text, arguments or results.
CREATE TABLE core.turn_profile (
    id bigserial PRIMARY KEY,
    turn_id uuid NOT NULL REFERENCES core.turn(id),
    source text NOT NULL CHECK (source IN ('core', 'stream', 'web', 'cli', 'desktop')),
    body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND pg_column_size(body) <= 32768),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX turn_profile_turn ON core.turn_profile (turn_id);
ALTER TABLE core.turn_profile ENABLE ROW LEVEL SECURITY;
