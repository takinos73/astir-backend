-- Run in astircmms before rotating DATABASE_URL. Catalog reads only.
-- No SET ROLE, grants, application data, credentials or session details.
WITH roles AS (
  SELECT 'astircmms_user'::regrole::oid AS old_id,
         'astir_cmms_prod'::regrole::oid AS new_id
), objects AS (
  SELECT c.oid,c.relname,c.relkind,c.relrowsecurity
  FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
), rights AS (
  SELECT relname,p.priv,
         has_table_privilege(old_id,oid,p.priv) AS old_ok,
         has_table_privilege(new_id,oid,p.priv) AS new_ok
  FROM objects CROSS JOIN roles
  CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(priv)
  WHERE relkind IN ('r','p','v','m','f') AND (relkind<>'m' OR p.priv='SELECT')
  UNION ALL
  SELECT relname,'NEXTVAL',
         has_sequence_privilege(old_id,oid,'USAGE,UPDATE'),
         has_sequence_privilege(new_id,oid,'USAGE,UPDATE')
  FROM objects CROSS JOIN roles WHERE relkind='S'
  UNION ALL
  SELECT proname,'EXECUTE',
         has_function_privilege(old_id,p.oid,'EXECUTE'),
         has_function_privilege(new_id,p.oid,'EXECUTE')
  FROM pg_catalog.pg_proc p CROSS JOIN roles WHERE p.pronamespace='public'::regnamespace
), report AS (
  SELECT 1 AS step,'Database and CMMS tables' AS check_name,
    current_database() || ' / ' || count(*) || ' of 10' AS result,
    current_database()='astircmms' AND count(*)=10 AS ok
  FROM objects WHERE relkind IN ('r','p') AND relname IN
    ('assets','lines','maintenance_tasks','task_executions','breakdowns','scheduled_maintenance',
     'preventive_packages','preventive_package_assignments','preventive_package_visits','preventive_package_visit_tasks')
  UNION ALL
  SELECT 2,'New login / CONNECT / public USAGE',
    concat_ws(' / ',rolcanlogin,has_database_privilege(new_id,current_database(),'CONNECT'),
              has_schema_privilege(new_id,'public','USAGE')),
    rolcanlogin AND (rolvaliduntil IS NULL OR rolvaliduntil>now()) AND rolconnlimit<>0
      AND has_database_privilege(new_id,current_database(),'CONNECT')
      AND has_schema_privilege(new_id,'public','USAGE')
  FROM roles JOIN pg_catalog.pg_roles ON oid=new_id
  UNION ALL
  SELECT 3,'Missing public privileges',count(*)::text,count(*)=0 FROM rights WHERE old_ok AND NOT new_ok
  UNION ALL
  SELECT 4,'Additional public privileges',count(*)::text,count(*)=0 FROM rights WHERE new_ok AND NOT old_ok
  UNION ALL
  SELECT 5,'Public tables with RLS',count(*)::text,count(*)=0 FROM objects WHERE relrowsecurity
  UNION ALL
  SELECT 6,'New role inherits old / can SET old',
    concat_ws(' / ',pg_has_role(new_id,old_id,'USAGE'),pg_has_role(new_id,old_id,'SET')),NULL
  FROM roles
  UNION ALL
  SELECT 7,'New role can use infrastructure owner',
    pg_has_role(new_id,'astir_infra_owner','SET,USAGE')::text,
    NOT pg_has_role(new_id,'astir_infra_owner','SET,USAGE') FROM roles
  UNION ALL
  SELECT 8,'Infrastructure roles with old / new direct ADMIN',
    count(*) FILTER(WHERE member=old_id)::text || ' / ' || count(*) FILTER(WHERE member=new_id)::text,NULL
  FROM pg_catalog.pg_auth_members CROSS JOIN roles WHERE admin_option AND roleid IN
    ('astir_infra_owner'::regrole,'astir_infra_app'::regrole,'astir_utilities_reader'::regrole)
  UNION ALL
  SELECT 9,'Existing sessions old / new (excluding this query)',
    count(*) FILTER(WHERE usesysid=old_id)::text || ' / ' || count(*) FILTER(WHERE usesysid=new_id)::text,NULL
  FROM pg_catalog.pg_stat_activity CROSS JOIN roles WHERE pid<>pg_backend_pid()
)
SELECT step,check_name,result,CASE WHEN ok IS NULL THEN 'INFO' WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag
FROM report ORDER BY step;
