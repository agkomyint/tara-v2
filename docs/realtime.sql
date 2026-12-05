-- Run on the Supabase project, not on the core database. Private Realtime channels: a member may listen on, and
-- send to, only `inbox:<their own account id>`, shown by a token the core signs (`crates/realtime`).
DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NULL THEN
    RAISE NOTICE 'realtime.messages not found; skipping';
    RETURN;
  END IF;
  EXECUTE 'DROP POLICY IF EXISTS "inbox members listen on their own topic" ON realtime.messages';
  EXECUTE 'DROP POLICY IF EXISTS "inbox members send to their own topic" ON realtime.messages';
  EXECUTE $p$CREATE POLICY "inbox members listen on their own topic" ON realtime.messages FOR SELECT TO authenticated
    USING (realtime.messages.extension = 'broadcast' AND (SELECT realtime.topic()) = 'inbox:' || (SELECT auth.uid())::text)$p$;
  EXECUTE $p$CREATE POLICY "inbox members send to their own topic" ON realtime.messages FOR INSERT TO authenticated
    WITH CHECK (realtime.messages.extension = 'broadcast' AND (SELECT realtime.topic()) = 'inbox:' || (SELECT auth.uid())::text)$p$;
END $$;
