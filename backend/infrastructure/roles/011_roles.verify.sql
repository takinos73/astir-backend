-- ASTIR CMMS | Read-only check for the dormant stage. Use the original creator login.
-- No role switch, no writes. Expect two OK rows before considering the next stage.
WITH wanted(role_name) AS (VALUES ('astir_infra_owner'),('astir_infra_app')),
checks AS (
  SELECT w.role_name, r.oid IS NOT NULL AS present,
    pg_catalog.shobj_description(r.oid,'pg_authid') =
      pg_catalog.format('ASTIR dormant roles v1 db=%s creator=%s role=%s',
        (SELECT oid FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()),
        CURRENT_USER::regrole::oid,r.oid) AS identity_ok,
    r.rolcanlogin AS login_enabled,
    (r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR r.rolbypassrls OR r.rolconnlimit<>-1 OR r.rolvaliduntil IS NOT NULL
      OR EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid)) AS elevated_or_changed,
    (NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid OR grantor=r.oid)
      AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=r.oid)=1
      AND EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE roleid=r.oid
        AND member=CURRENT_USER::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    ) AS admin_only,
    (pg_catalog.has_database_privilege(r.oid,current_database(),'CREATE')
      OR pg_catalog.has_schema_privilege(r.oid,'public','CREATE')) AS can_create,
    (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
        pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR pg_catalog.has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')
      ELSE false END) AS public_objects,
    (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND p.prosecdef AND pg_catalog.has_function_privilege(r.oid,p.oid,'EXECUTE')) AS definer_routines
  FROM wanted w LEFT JOIN pg_catalog.pg_roles r ON r.rolname=w.role_name
)
SELECT *, CASE WHEN NOT present THEN 'MISSING'
  WHEN identity_ok AND NOT login_enabled AND NOT elevated_or_changed AND admin_only
    AND NOT can_create AND public_objects=0 AND definer_routines=0
    AND pg_catalog.to_regnamespace('infrastructure') IS NULL THEN 'OK'
  ELSE 'REVIEW' END AS flag
FROM checks ORDER BY role_name;
