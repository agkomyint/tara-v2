-- Who asked to be shown by name on the leaderboard. Everyone else is counted and shown as "Member".
CREATE TABLE core.leaderboard_name (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    shown boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.leaderboard_name ENABLE ROW LEVEL SECURITY;
