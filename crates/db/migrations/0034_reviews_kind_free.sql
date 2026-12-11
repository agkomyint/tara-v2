-- Reviews kind becomes a free-text tag (crypto, token, protocol, chain, ...).
-- Old code only writes the original seven, all of which satisfy the new
-- pattern, so old code keeps working on the new schema during blue-green.
DO $$ DECLARE r RECORD; BEGIN
  FOR r IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'core.review'::regclass AND pg_get_constraintdef(oid) LIKE '%kind IN%' LOOP
    EXECUTE format('ALTER TABLE core.review DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE core.review DROP CONSTRAINT IF EXISTS review_kind_check;
ALTER TABLE core.review ADD CONSTRAINT review_kind_check CHECK (kind ~ '^[a-z0-9-]{1,30}$');
CREATE INDEX IF NOT EXISTS review_kind_idx ON core.review (kind);
CREATE INDEX IF NOT EXISTS review_item_name_lower_idx ON core.review (lower(item_name));
