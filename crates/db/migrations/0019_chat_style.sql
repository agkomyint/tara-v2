-- How a person wants their chat threads shown, the same on every app. Only what they chose is kept; the rest is
-- the default in packages/sdk/src/thread-style.json, which also says what is allowed.
CREATE TABLE core.chat_style (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    style jsonb NOT NULL CHECK (jsonb_typeof(style) = 'object' AND pg_column_size(style) <= 4096),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.chat_style ENABLE ROW LEVEL SECURITY;
