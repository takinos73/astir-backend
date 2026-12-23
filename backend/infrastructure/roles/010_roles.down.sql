-- ASTIR CMMS | Only for undoing the dormant role stage, before schema creation.
-- Refuse changed roles, external memberships, settings or dependencies.
-- No DROP OWNED, REASSIGN OWNED, privilege revocations or CASCADE.
DO $registry_undo$
DECLARE
  dbid oid := (SELECT oid FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database());
  creator oid := CURRENT_USER::regrole;
  target record;
BEGIN
  PERFORM pg_catalog.set_config('search_path','pg_catalog',true);
  PERFORM set_config('lock_timeout','3s',true);
  IF current_user<>session_user OR to_regnamespace('infrastructure') IS NOT NULL OR
     (SELECT count(*) FROM pg_roles WHERE rolname IN ('astir_infra_owner','astir_infra_app'))<>2 THEN
    RAISE EXCEPTION 'Requires original login, both dormant roles and no infrastructure schema';
  END IF;
  FOR target IN SELECT * FROM pg_roles WHERE rolname IN ('astir_infra_owner','astir_infra_app')
  LOOP
    IF shobj_description(target.oid,'pg_authid') IS DISTINCT FROM
         format('ASTIR dormant roles v1 db=%s creator=%s role=%s',dbid,creator,target.oid)
       OR target.rolcanlogin OR target.rolsuper OR target.rolinherit OR target.rolcreatedb
       OR target.rolcreaterole OR target.rolreplication OR target.rolbypassrls
       OR target.rolconnlimit<>-1 OR target.rolvaliduntil IS NOT NULL
       OR EXISTS (SELECT FROM pg_db_role_setting WHERE setrole=target.oid)
       OR EXISTS (SELECT FROM pg_auth_members WHERE member=target.oid OR grantor=target.oid)
       OR (SELECT count(*) FROM pg_auth_members WHERE roleid=target.oid)<>1
       OR NOT EXISTS (SELECT FROM pg_auth_members WHERE roleid=target.oid AND member=creator
          AND admin_option AND NOT inherit_option AND NOT set_option) THEN
      RAISE EXCEPTION 'Unexpected identity, role attributes or membership for %',target.rolname;
    END IF;
  END LOOP;
  -- PostgreSQL also refuses to drop roles that still own objects or have dependent grants.
  DROP ROLE astir_infra_app, astir_infra_owner;
END
$registry_undo$;
