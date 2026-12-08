-- How much Tara asks before acting, per account. `standard` is today's behaviour
-- (destructive/external tools ask, reads never do). `strict` asks for every tool.
-- `yolo` runs approvals through without asking; questions still surface.
CREATE TABLE core.approval (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    mode text NOT NULL DEFAULT 'standard' CHECK (mode IN ('standard', 'strict', 'yolo')),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.approval ENABLE ROW LEVEL SECURITY;
