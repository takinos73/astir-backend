-- Read only. Run in PROD NEW before 801. Confirm your own active Admin ID.
WITH checks AS (
  SELECT current_database()='astircmms' AND session_user='astir_cmms_prod'
    AND current_user='astircmms_user' AS identity_ok,
    EXISTS (SELECT FROM pg_catalog.pg_namespace n WHERE n.nspname='cmms_auth'
      AND n.nspowner=current_user::regrole AND has_schema_privilege(n.oid,'CREATE')
      AND NOT EXISTS (SELECT FROM aclexplode(n.nspacl) g WHERE g.grantee<>n.nspowner)) AS schema_ok,
    EXISTS (SELECT FROM pg_catalog.pg_class c WHERE c.oid=to_regclass('cmms_auth.utilities_sessions')
      AND c.relowner=current_user::regrole AND c.relkind='r') AS sessions_ok,
    to_regclass('cmms_auth.personal_credentials') IS NULL
      AND to_regclass('cmms_auth.access_events') IS NULL AS new_tables_absent
)
SELECT CASE WHEN identity_ok AND schema_ok AND sessions_ok AND new_tables_absent AND t.id IS NOT NULL
       THEN 'OK' ELSE 'REVIEW' END AS flag, checks.*,t.id AS admin_id,t.name
FROM checks LEFT JOIN public.technicians t ON t.active AND t.is_user AND lower(trim(t.role::text))='admin'
ORDER BY t.id;
