-- Live streams from a phone or a screen. The picture goes through LiveKit, which records it to the file bucket; this
-- table holds who is streaming, the state and where the recording is. Nothing is deleted: a recording is archived.
CREATE TABLE core.live_stream (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner uuid NOT NULL,
    title text NOT NULL,
    visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'members')),
    -- created: made, not yet started; live: someone is publishing; ending: stopped, the recording is finishing;
    -- ready: the recording can be played; failed: it ended with nothing to play.
    status text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'live', 'ending', 'ready', 'failed')),
    room text NOT NULL,
    egress_id text,
    file_key text,
    size_bytes bigint NOT NULL DEFAULT 0,
    duration_ms bigint NOT NULL DEFAULT 0,
    archived boolean NOT NULL DEFAULT false,
    once text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    ended_at timestamptz,
    UNIQUE (owner, once)
);
CREATE INDEX live_stream_owner ON core.live_stream (owner, created_at DESC);
CREATE INDEX live_stream_live ON core.live_stream (status, visibility) WHERE status IN ('live', 'ending');
ALTER TABLE core.live_stream ENABLE ROW LEVEL SECURITY;
