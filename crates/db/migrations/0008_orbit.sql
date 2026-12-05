-- What a session has open in Orbit: tabs, the one shown, and what each shows. The apps' data stays with the account.
ALTER TABLE core.chat ADD COLUMN orbit jsonb CHECK (jsonb_typeof(orbit) = 'object');
