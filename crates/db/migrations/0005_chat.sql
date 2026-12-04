-- Chats and the work of answering them. Everything a worker needs is here, so a restart loses nothing.
CREATE TABLE core.chat (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
CREATE INDEX chat_account_idx ON core.chat (account_id, updated_at DESC) WHERE archived_at IS NULL;

-- One message a person sent and everything done to answer it. The sender picks the id, so a retry adds nothing.
CREATE TABLE core.turn (
    id uuid PRIMARY KEY,
    chat_id uuid NOT NULL REFERENCES core.chat(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    seq bigint GENERATED ALWAYS AS IDENTITY,
    model text NOT NULL,
    -- A subagent: a turn another turn started with one of its tool calls. It sees only the task it was given.
    parent_id uuid REFERENCES core.turn(id),
    parent_call text,
    -- `waiting`: for its subagents. No worker holds it meanwhile.
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'waiting', 'done', 'failed', 'stopped')),
    error text,
    -- Failed tries so far.
    attempts integer NOT NULL DEFAULT 0,
    -- Goes up each time a worker takes the turn. A worker holding an older number may not write.
    epoch integer NOT NULL DEFAULT 0,
    lease_until timestamptz,
    not_before timestamptz NOT NULL DEFAULT now(),
    stop_requested boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
);
-- The database itself refuses two replies at once in one chat. Subagents run beside each other.
CREATE UNIQUE INDEX turn_one_reply_idx ON core.turn (chat_id) WHERE status IN ('running', 'waiting') AND parent_id IS NULL;
CREATE UNIQUE INDEX turn_agent_idx ON core.turn (parent_id, parent_call) WHERE parent_id IS NOT NULL;
CREATE INDEX turn_open_idx ON core.turn (seq) WHERE status IN ('queued', 'running', 'waiting');
CREATE INDEX turn_chat_idx ON core.turn (chat_id, seq);
CREATE INDEX turn_account_open_idx ON core.turn (account_id) WHERE status IN ('queued', 'running', 'waiting');

-- `body` is a message as the model reads it.
CREATE TABLE core.message (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    turn_id uuid NOT NULL REFERENCES core.turn(id),
    body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_turn_idx ON core.message (turn_id, id);

-- Written before a tool is called. A row without `finished_at` means nobody knows whether it happened.
CREATE TABLE core.tool_run (
    turn_id uuid NOT NULL REFERENCES core.turn(id),
    call_id text NOT NULL,
    name text NOT NULL,
    ok boolean,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    PRIMARY KEY (turn_id, call_id)
);

ALTER TABLE core.chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.turn ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.message ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tool_run ENABLE ROW LEVEL SECURITY;
