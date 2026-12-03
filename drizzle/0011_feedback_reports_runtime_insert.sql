-- PREPARED, NOT APPLIED. Like 0008 to 0010 this file has no journal entry; the owner applies it by hand (psql -f, as
-- the table owner), first on a copy of the live branch, never before an explicit decision.
-- Why: 0010 enables row level security on feedback_reports but gives the runtime role goal_clicker_app
-- (scripts/migration/runtime-role.sql) nothing. As that role the app cannot see the table (the form stays hidden) and
-- cannot insert. This file adds exactly one right: goal_clicker_app may INSERT reports. No SELECT, UPDATE or DELETE,
-- no policy for any other role; reading the reports stays with the owner. The app creates the id itself and does
-- not use RETURNING, which would need SELECT.
-- Additive on purpose: 0010 stays unchanged, so an installation that already has 0010 only needs this file.
-- Order: after runtime-role.sql and 0010. If the role or the table is missing, this file changes nothing (it says so
-- in a notice) and can simply be run again later. Idempotent.
-- Rollback:
--   DROP POLICY IF EXISTS goal_clicker_app_insert ON feedback_reports;
--   REVOKE INSERT ON feedback_reports FROM goal_clicker_app;
DO $$
BEGIN
  IF to_regclass('public.feedback_reports') IS NULL THEN
    RAISE NOTICE '0011 skipped: table feedback_reports does not exist yet (apply 0010 first)';
  ELSIF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'goal_clicker_app') THEN
    RAISE NOTICE '0011 skipped: role goal_clicker_app does not exist (scripts/migration/runtime-role.sql)';
  ELSE
    GRANT INSERT ON public.feedback_reports TO goal_clicker_app;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'feedback_reports' AND policyname = 'goal_clicker_app_insert') THEN
      CREATE POLICY goal_clicker_app_insert ON public.feedback_reports FOR INSERT TO goal_clicker_app WITH CHECK (true);
    END IF;
  END IF;
END $$;
