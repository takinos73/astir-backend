-- ASTIR CMMS 6.0. Optional single read-only catalog query for pgAdmin.
-- No application rows, credentials, definitions of functions, or changes.
-- Run on astircmms. Missing names call for review, not automatic creation.
WITH wanted(ns,rel) AS (VALUES
  ('public','lines'),
  ('public','assets'),
  ('public','maintenance_tasks'),
  ('public','task_executions'),
  ('public','technicians'),
  ('public','roles_config'),
  ('public','breakdowns'),
  ('public','breakdown_state_history'),
  ('public','breakdown_restore_edit_audit'),
  ('public','scheduled_maintenance'),
  ('public','scheduled_maintenance_edit_audit'),
  ('public','maintenance_reports'),
  ('public','preventive_packages'),
  ('public','preventive_package_assignments'),
  ('public','preventive_package_visits'),
  ('public','preventive_package_visit_tasks'),
  ('public','preventive_visit_undo_audit'),
  ('public','attachments'),
  ('public','preventive_rule_attachment_links'),
  ('public','preventive_rule_attachments'),
  ('public','mobile_pilot_activations'),
  ('public','mobile_pilot_existing_work'),
  ('public','mobile_pilot_incidents'),
  ('public','mobile_pilot_sessions'),
  ('public','mobile_pilot_users'),
  ('public','mobile_pilot_work'),
  ('infrastructure','categories'),
  ('infrastructure','systems'),
  ('infrastructure','locations'),
  ('infrastructure','system_locations'),
  ('infrastructure','assets'),
  ('infrastructure','audit_events'),
  ('infrastructure','asset_profiles')
), target AS (
  SELECT w.*, c.oid,c.relkind,c.relrowsecurity
  FROM wanted w
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname=w.ns
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid AND c.relname=w.rel
)
SELECT current_database() AS database_name,ns AS schema_name,rel AS object_name,
  CASE WHEN current_database()<>'astircmms' THEN 'WRONG DATABASE'
       WHEN oid IS NULL THEN 'NOT FOUND'
       WHEN relkind IN ('r','p') THEN 'TABLE' ELSE 'OTHER TYPE' END AS object_check,
  relrowsecurity AS rls_enabled,
  (SELECT string_agg(a.attname || ' ' || pg_catalog.format_type(a.atttypid,a.atttypmod) ||
          CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END, ', ' ORDER BY a.attnum)
   FROM pg_catalog.pg_attribute a WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
     AND (a.attname='id' OR a.attname LIKE '%\_id' ESCAPE '\' OR
          a.attname IN ('code','serial_number','kind','status','type','is_planned','frequency_hours','archived_at','deleted_at'))) AS key_columns,
  (SELECT string_agg(pg_catalog.pg_get_constraintdef(k.oid), ' | ' ORDER BY k.conname)
   FROM pg_catalog.pg_constraint k WHERE k.conrelid=t.oid AND k.contype IN ('p','f','u')) AS keys_and_links,
  (SELECT count(*) FROM pg_catalog.pg_trigger g WHERE g.tgrelid=t.oid AND NOT g.tgisinternal AND g.tgenabled<>'D') AS enabled_custom_triggers
FROM target t ORDER BY ns,rel;
