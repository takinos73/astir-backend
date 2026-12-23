-- ASTIR CMMS | 000 | Metadata only. Open a NEW Query Tool for the CMMS database.
-- Execute this entire file alone. One SELECT, no transaction or session changes.
-- Share only the result grid. Never include a connection string or credentials.
-- This is a preliminary check of THIS session, not approval to run a migration.
WITH
db AS (
  SELECT d.oid, d.datdba, d.datconnlimit, d.datcollate, d.datctype,
         r.oid AS role_id, r.rolsuper, r.rolcreaterole, r.rolconnlimit
  FROM pg_catalog.pg_database d
  JOIN pg_catalog.pg_roles r ON r.rolname = CURRENT_USER
  WHERE d.datname = pg_catalog.current_database()
),
expected(name) AS (
  VALUES ('assets'), ('lines'), ('maintenance_tasks'), ('task_executions'),
         ('breakdowns'), ('scheduled_maintenance'), ('preventive_packages'),
         ('preventive_package_assignments'), ('preventive_package_visits'),
         ('preventive_package_visit_tasks')
),
objects AS (
  SELECT c.oid, c.relname, c.relowner, c.relacl, n.nspname
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN expected e ON e.name = c.relname
  WHERE c.relkind IN ('r','p') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
),
stats AS (
  SELECT count(*) FILTER (WHERE nspname='public') AS in_public,
         count(*) FILTER (WHERE nspname<>'public') AS elsewhere,
         count(*) FILTER (WHERE pg_catalog.pg_has_role(relowner,'USAGE')) AS owned,
         count(*) FILTER (WHERE pg_catalog.has_table_privilege(oid,'INSERT,UPDATE,DELETE,TRUNCATE')) AS writable,
         count(*) FILTER (WHERE EXISTS (
           SELECT FROM pg_catalog.aclexplode(relacl) a WHERE a.grantee=0
         )) AS public_grants
  FROM objects
),
facts AS (
  SELECT db.*, stats.*,
    pg_catalog.current_setting('server_version_num')::integer AS ver,
    pg_catalog.to_regnamespace('infrastructure') IS NOT NULL AS occupied,
    pg_catalog.has_database_privilege(db.oid,'CREATE') AS can_create,
    pg_catalog.pg_is_in_recovery() OR pg_catalog.current_setting('transaction_read_only')='on' AS readonly,
    (SELECT count(*) FROM pg_catalog.pg_event_trigger WHERE evtenabled <> 'D') AS triggers,
    (SELECT count(*) FROM pg_catalog.pg_default_acl WHERE defaclrole=db.role_id AND defaclnamespace=0) AS defaults,
    (SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE backend_type='client backend') AS clients
  FROM db CROSS JOIN stats
)
SELECT v.step, v.check_name, v.result, v.flag
FROM facts f CROSS JOIN LATERAL (VALUES
 (1,'PostgreSQL version',pg_catalog.current_setting('server_version'),CASE WHEN ver<130000 THEN 'STOP' ELSE 'INFO' END),
 (2,'Database locale / encoding',datcollate::text || ' / ' || datctype::text || ' / ' || pg_catalog.current_setting('server_encoding'),'INFO'),
 (3,'CMMS tables in public',in_public::text || ' / 10',CASE WHEN in_public=10 THEN 'OK' ELSE 'CHECK' END),
 (4,'Matching tables in other schemas',elsewhere::text,CASE WHEN elsewhere>0 THEN 'CHECK' ELSE 'OK' END),
 (5,'Schema infrastructure',CASE WHEN occupied THEN 'EXISTS' ELSE 'ABSENT' END,CASE WHEN occupied THEN 'STOP' ELSE 'OK' END),
 (6,'Read-only or replica',readonly::text,CASE WHEN readonly THEN 'CHECK' ELSE 'INFO' END),
 (7,'Session can create schema',can_create::text,CASE WHEN can_create THEN 'INFO' ELSE 'CHECK' END),
 (8,'Session superuser / database owner rights',rolsuper::text || ' / ' || pg_catalog.pg_has_role(datdba,'USAGE')::text,'INFO'),
 (9,'Session has CREATEROLE or superuser',(rolcreaterole OR rolsuper)::text,'INFO'),
 (10,'CMMS tables with owner rights',owned::text,CASE WHEN owned>0 THEN 'CHECK' ELSE 'INFO' END),
 (11,'CMMS tables with write rights',writable::text,CASE WHEN writable>0 THEN 'CHECK' ELSE 'INFO' END),
 (12,'CMMS tables with explicit PUBLIC grants',public_grants::text,CASE WHEN public_grants>0 THEN 'CHECK' ELSE 'OK' END),
 (13,'Global default ACL entries for this role',defaults::text,CASE WHEN defaults>0 THEN 'CHECK' ELSE 'INFO' END),
 (14,'Enabled database event triggers',triggers::text,CASE WHEN triggers>0 THEN 'CHECK' ELSE 'OK' END),
 (15,'Client connections / server max (snapshot)',clients::text || ' / ' || pg_catalog.current_setting('max_connections'),'INFO'),
 (16,'DB / role connection limits (-1 = unlimited)',datconnlimit::text || ' / ' || rolconnlimit::text,'INFO')
) AS v(step,check_name,result,flag)
ORDER BY v.step;
