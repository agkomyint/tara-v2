-- People: what someone chooses to show of themselves, and whom they have blocked. Name and picture stay with sign-in.
CREATE TABLE core.profile (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    handle text UNIQUE CHECK (handle ~ '^[a-z0-9][a-z0-9_-]{2,29}$'),
    about text NOT NULL DEFAULT '' CHECK (char_length(about) <= 500),
    -- Off until the person turns it on. Only a listed profile can be found.
    listed boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT profile_listed_has_handle CHECK (NOT listed OR handle IS NOT NULL)
);
ALTER TABLE core.profile ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.block (
    blocker_id uuid NOT NULL REFERENCES core.account(id),
    blocked_id uuid NOT NULL REFERENCES core.account(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
CREATE INDEX block_blocked_idx ON core.block (blocked_id);
ALTER TABLE core.block ENABLE ROW LEVEL SECURITY;

-- Messages between members. Nothing is deleted: each person declines or archives their own side.
CREATE TABLE core.thread (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('direct', 'group')),
    subject text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 120),
    -- The two ids of a one-to-one thread without a subject, so there is only ever one.
    direct_key text UNIQUE,
    created_by uuid NOT NULL REFERENCES core.account(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_message_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX thread_creator_idx ON core.thread (created_by, created_at DESC);
ALTER TABLE core.thread ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.thread_member (
    thread_id uuid NOT NULL REFERENCES core.thread(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    -- 'request': a first message from a stranger, waiting for this person's yes.
    status text NOT NULL CHECK (status IN ('active', 'request', 'declined')),
    last_read bigint NOT NULL DEFAULT 0,
    archived boolean NOT NULL DEFAULT false,
    muted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (thread_id, account_id)
);
CREATE INDEX thread_member_account_idx ON core.thread_member (account_id, status);
ALTER TABLE core.thread_member ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.thread_message (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thread_id uuid NOT NULL REFERENCES core.thread(id),
    author_id uuid NOT NULL REFERENCES core.account(id),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    -- The request that sent it, so running the request again sends nothing twice.
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (author_id, once)
);
CREATE INDEX thread_message_thread_idx ON core.thread_message (thread_id, id DESC);
CREATE INDEX thread_message_author_idx ON core.thread_message (author_id, created_at DESC);
ALTER TABLE core.thread_message ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.thread_report (
    thread_id uuid NOT NULL REFERENCES core.thread(id),
    reporter_id uuid NOT NULL REFERENCES core.account(id),
    reported_id uuid NOT NULL REFERENCES core.account(id),
    reason text NOT NULL CHECK (char_length(reason) <= 1000),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (thread_id, reporter_id, reported_id)
);
CREATE INDEX thread_report_reported_idx ON core.thread_report (reported_id, created_at) WHERE status = 'open';
ALTER TABLE core.thread_report ENABLE ROW LEVEL SECURITY;
