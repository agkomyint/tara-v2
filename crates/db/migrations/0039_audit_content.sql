-- HQ's changes to what members read (announcements, and later reviews and projects) are logged as 'content'.
-- Widening the check only: the code before this one never writes the new value.
ALTER TABLE core.audit DROP CONSTRAINT IF EXISTS audit_category_check;
ALTER TABLE core.audit ADD CONSTRAINT audit_category_check CHECK (category IN ('money', 'access', 'settings', 'content'));
