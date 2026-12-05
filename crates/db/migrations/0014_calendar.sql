-- Calendar: events members invite each other to, and each person's own tasks. Nothing is deleted: an event is
-- cancelled, a guest is marked removed, and a task is archived.
CREATE TABLE core.event (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
    -- The request that made it, so running the request again makes nothing twice.
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at),
    UNIQUE (owner_id, once)
);
CREATE INDEX event_owner_idx ON core.event (owner_id, starts_at);
CREATE INDEX event_owner_made_idx ON core.event (owner_id, created_at);
ALTER TABLE core.event ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.event_guest (
    event_id uuid NOT NULL REFERENCES core.event(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    response text NOT NULL DEFAULT 'pending' CHECK (response IN ('pending', 'accepted', 'declined')),
    removed boolean NOT NULL DEFAULT false,
    PRIMARY KEY (event_id, account_id)
);
CREATE INDEX event_guest_account_idx ON core.event_guest (account_id) WHERE NOT removed;
ALTER TABLE core.event_guest ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.task (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
    status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done', 'archived')),
    -- The person's own day; NULL is someday.
    due_on date,
    -- When it is planned to be done, for `minutes`.
    scheduled_at timestamptz,
    minutes integer NOT NULL DEFAULT 30 CHECK (minutes BETWEEN 5 AND 480),
    done_at timestamptz,
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, once)
);
CREATE INDEX task_owner_idx ON core.task (owner_id, status, created_at);
ALTER TABLE core.task ENABLE ROW LEVEL SECURITY;
