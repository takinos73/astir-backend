-- ASTIR CMMS | Roles only, PostgreSQL 17+. For review before any live use.
-- One atomic statement. Both roles remain dormant. No credentials or schema grants.
DO $registry_roles$
DECLARE
  dbid oid := (SELECT oid FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database());
  creator oid := CURRENT_USER::regrole;
  target record;
BEGIN
  PERFORM pg_catalog.set_config('search_path','pg_catalog',true);
  PERFORM set_config('lock_timeout','3s',true);
  PERFORM set_config('createrole_self_grant','',true);
  IF current_user <> session_user OR NOT EXISTS (
    SELECT FROM pg_roles WHERE oid=creator AND rolcreaterole AND NOT rolsuper
  ) THEN
    RAISE EXCEPTION 'Use the reviewed, non-superuser CREATEROLE login without SET ROLE';
  END IF;
  IF to_regnamespace('infrastructure') IS NOT NULL OR
     EXISTS (SELECT FROM pg_roles WHERE rolname IN ('astir_infra_owner','astir_infra_app')) THEN
    RAISE EXCEPTION 'Existing schema or role. No roles will be reused or modified.';
  END IF;
  IF (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relkind IN ('r','p') AND relname IN ('assets','lines','maintenance_tasks',
      'task_executions','breakdowns','scheduled_maintenance','preventive_packages',
      'preventive_package_assignments','preventive_package_visits','preventive_package_visit_tasks')) <> 10 THEN
    RAISE EXCEPTION 'Expected CMMS tables not found. Check the target database.';
  END IF;

  CREATE ROLE astir_infra_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  CREATE ROLE astir_infra_app   NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

  FOR target IN SELECT oid,rolname FROM pg_roles
    WHERE rolname IN ('astir_infra_owner','astir_infra_app')
  LOOP
    -- The only permitted membership is the creator's automatic admin-only grant.
    IF NOT EXISTS (SELECT FROM pg_auth_members WHERE roleid=target.oid AND member=creator
          AND admin_option AND NOT inherit_option AND NOT set_option)
       OR EXISTS (SELECT FROM pg_auth_members WHERE member=target.oid OR
          (roleid=target.oid AND (member<>creator OR inherit_option OR set_option))) THEN
      RAISE EXCEPTION 'Unexpected role membership for %',target.rolname;
    END IF;
    IF has_database_privilege(target.oid,dbid,'CREATE')
       OR has_schema_privilege(target.oid,'public','CREATE')
       OR EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND
         CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
           has_table_privilege(target.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
           OR has_any_column_privilege(target.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
         WHEN c.relkind='S' THEN has_sequence_privilege(target.oid,c.oid,'USAGE,SELECT,UPDATE')
         ELSE false END)
       OR EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
         AND p.prosecdef AND has_function_privilege(target.oid,p.oid,'EXECUTE')) THEN
      RAISE EXCEPTION 'Unexpected public access for %. Both roles rolled back.',target.rolname;
    END IF;
    EXECUTE format('COMMENT ON ROLE %I IS %L',target.rolname,
      format('ASTIR dormant roles v1 db=%s creator=%s role=%s',dbid,creator,target.oid));
  END LOOP;
END
$registry_roles$;
