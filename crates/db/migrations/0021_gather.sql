-- Gather: call rooms, and the "meet someone now" queue. Nothing about a call itself is stored.
CREATE TABLE core.meet_room (
    code text PRIMARY KEY CHECK (char_length(code) = 11),
    created_by uuid NOT NULL REFERENCES core.account(id),
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (created_by, once)
);
CREATE INDEX meet_room_creator_idx ON core.meet_room (created_by, created_at DESC);
ALTER TABLE core.meet_room ENABLE ROW LEVEL SECURITY;

-- A match on offer between two people. It is open until both say yes (it gets a room) or it is closed.
CREATE TABLE core.gather_match (
    id uuid PRIMARY KEY,
    a_id uuid NOT NULL REFERENCES core.account(id),
    b_id uuid NOT NULL REFERENCES core.account(id),
    a_ready boolean NOT NULL DEFAULT false,
    b_ready boolean NOT NULL DEFAULT false,
    reason text NOT NULL,
    ready_by timestamptz NOT NULL,
    room_code text REFERENCES core.meet_room(code),
    closed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (a_id <> b_id)
);
CREATE INDEX gather_match_pair_idx ON core.gather_match (a_id, b_id, created_at DESC);
ALTER TABLE core.gather_match ENABLE ROW LEVEL SECURITY;

-- One row for each person waiting now. It goes when they leave, stop checking in, or are sent to a call.
CREATE TABLE core.gather_queue (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    topic text NOT NULL CHECK (char_length(topic) <= 200),
    languages text[] NOT NULL,
    match_id uuid REFERENCES core.gather_match(id),
    joined_at timestamptz NOT NULL DEFAULT now(),
    heartbeat_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.gather_queue ENABLE ROW LEVEL SECURITY;
