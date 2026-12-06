-- Gather matching: what a person wants to meet about, planned meetings, drop-ins and "meet again".

-- What someone says about themselves for matching. The four tag columns are short English words, filled by whoever
-- saves the profile (Tara reads the sentences, in any language).
CREATE TABLE core.gather_profile (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    opted_in boolean NOT NULL DEFAULT false,
    working_on text NOT NULL DEFAULT '' CHECK (char_length(working_on) <= 300),
    can_help text NOT NULL DEFAULT '' CHECK (char_length(can_help) <= 300),
    looking_for text NOT NULL DEFAULT '' CHECK (char_length(looking_for) <= 300),
    languages text[] NOT NULL DEFAULT '{}',
    timezone text NOT NULL DEFAULT 'UTC',
    availability jsonb NOT NULL DEFAULT '[]',
    per_week int NOT NULL DEFAULT 1 CHECK (per_week BETWEEN 1 AND 3),
    group_preference text NOT NULL DEFAULT 'any' CHECK (group_preference IN ('pair', 'group', 'any')),
    offers text[] NOT NULL DEFAULT '{}',
    needs text[] NOT NULL DEFAULT '{}',
    topics text[] NOT NULL DEFAULT '{}',
    industry text,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.gather_profile ENABLE ROW LEVEL SECURITY;

-- A meeting the daily round proposed. Live matches stay in core.gather_match.
CREATE TABLE core.gather_meeting (
    id uuid PRIMARY KEY,
    status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'cancelled')),
    starts_at timestamptz NOT NULL,
    minutes int NOT NULL DEFAULT 30,
    reason text NOT NULL,
    agenda text NOT NULL,
    respond_by timestamptz NOT NULL,
    room_code text REFERENCES core.meet_room(code),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gather_meeting_open_idx ON core.gather_meeting (respond_by) WHERE status = 'proposed';
ALTER TABLE core.gather_meeting ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.gather_member (
    meeting_id uuid NOT NULL REFERENCES core.gather_meeting(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    response text NOT NULL DEFAULT 'pending' CHECK (response IN ('pending', 'accepted', 'declined')),
    intro text NOT NULL DEFAULT '',
    meet_again boolean,
    responded_at timestamptz,
    PRIMARY KEY (meeting_id, account_id)
);
CREATE INDEX gather_member_account_idx ON core.gather_member (account_id);
ALTER TABLE core.gather_member ENABLE ROW LEVEL SECURITY;

-- Live matches: when each said yes, who turned it down, and whether each would meet again.
ALTER TABLE core.gather_match ADD COLUMN a_ready_at timestamptz;
ALTER TABLE core.gather_match ADD COLUMN b_ready_at timestamptz;
ALTER TABLE core.gather_match ADD COLUMN passed_by uuid;
ALTER TABLE core.gather_match ADD COLUMN a_again boolean;
ALTER TABLE core.gather_match ADD COLUMN b_again boolean;
CREATE INDEX gather_match_b_idx ON core.gather_match (b_id, created_at DESC);

-- A drop-in: one member hosts a 30-minute topic and up to three others join.
CREATE TABLE core.gather_open (
    id uuid PRIMARY KEY,
    host_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
    about text NOT NULL DEFAULT '' CHECK (char_length(about) <= 300),
    language text NOT NULL DEFAULT '' CHECK (char_length(language) <= 40),
    starts_at timestamptz NOT NULL,
    minutes int NOT NULL DEFAULT 30,
    room_code text NOT NULL REFERENCES core.meet_room(code),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled')),
    once text NOT NULL CHECK (char_length(once) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (host_id, once)
);
CREATE INDEX gather_open_when_idx ON core.gather_open (starts_at) WHERE status = 'open';
ALTER TABLE core.gather_open ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.gather_open_member (
    open_id uuid NOT NULL REFERENCES core.gather_open(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    joined_at timestamptz NOT NULL DEFAULT now(),
    -- Set on leaving the call; the seat is held a little while, then given back.
    left_at timestamptz,
    PRIMARY KEY (open_id, account_id)
);
ALTER TABLE core.gather_open_member ENABLE ROW LEVEL SECURITY;

-- One row for each day's matching round, so several copies of the core run it once.
CREATE TABLE core.gather_round (
    day date PRIMARY KEY,
    ran_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.gather_round ENABLE ROW LEVEL SECURITY;
