-- Staff restoring a hidden project, or dismissing its reports, starts its count again (as reviews already do).
ALTER TABLE core.project ADD COLUMN reports_cleared_at timestamptz;
