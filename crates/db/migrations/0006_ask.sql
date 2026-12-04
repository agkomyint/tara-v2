-- Whether the app that sent the message can put a question to the person.
ALTER TABLE core.turn ADD COLUMN can_ask boolean NOT NULL DEFAULT false;

-- A tool call that waits for the person: a question the model asked, or an action that needs their yes.
CREATE TABLE core.ask (
    turn_id uuid NOT NULL REFERENCES core.turn(id),
    call_id text NOT NULL,
    n bigint GENERATED ALWAYS AS IDENTITY,
    kind text NOT NULL CHECK (kind IN ('question', 'approval')),
    -- What the person is shown.
    body jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    answer jsonb,
    answered_at timestamptz,
    -- The call has its answer in the messages; nothing more is waited for.
    closed_at timestamptz,
    PRIMARY KEY (turn_id, call_id)
);

ALTER TABLE core.ask ENABLE ROW LEVEL SECURITY;
