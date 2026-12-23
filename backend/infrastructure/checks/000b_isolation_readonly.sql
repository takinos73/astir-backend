-- ASTIR CMMS | pgAdmin | run alone in a fresh Query Tool on the same database.
-- One metadata-only SELECT. Counts only. No account names or application records.
-- PUBLIC (ACL grantee 0) means all roles. The schema named public is separate.
WITH ns AS (
  SELECT oid,nspowner,nspacl FROM pg_catalog.pg_namespace WHERE nspname='public'
), rels AS (
  SELECT c.oid,c.relkind,c.relacl FROM pg_catalog.pg_class c
  JOIN ns ON ns.oid=c.relnamespace WHERE c.relkind IN ('r','p','v','m','f','S')
), grants_all AS (
  SELECT DISTINCT r.oid,r.relkind
  FROM rels r CROSS JOIN LATERAL pg_catalog.aclexplode(r.relacl) g
  WHERE g.grantee=0
), checks AS (
  SELECT 1 AS step, 'PUBLIC can CREATE in public' AS check_name, count(*) AS hits
  FROM ns CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(nspacl,pg_catalog.acldefault('n',nspowner))) g
  WHERE g.grantee=0 AND g.privilege_type='CREATE'
  UNION ALL
  SELECT 2,'PUBLIC can CREATE schemas in database',count(*)
  FROM pg_catalog.pg_database d CROSS JOIN LATERAL
    pg_catalog.aclexplode(coalesce(d.datacl,pg_catalog.acldefault('d',d.datdba))) g
  WHERE d.datname=pg_catalog.current_database() AND g.grantee=0 AND g.privilege_type='CREATE'
  UNION ALL
  SELECT 3,'Tables and views with PUBLIC grants',count(*) FROM grants_all WHERE relkind<>'S'
  UNION ALL
  SELECT 4,'Sequences with PUBLIC grants',count(*) FROM grants_all WHERE relkind='S'
  UNION ALL
  SELECT 5,'Columns with PUBLIC grants',count(*)
  FROM pg_catalog.pg_attribute a JOIN rels r ON r.oid=a.attrelid
  WHERE a.attnum>0 AND NOT a.attisdropped AND EXISTS
    (SELECT FROM pg_catalog.aclexplode(a.attacl) g WHERE g.grantee=0)
  UNION ALL
  SELECT 6,'SECURITY DEFINER routines executable by PUBLIC in public',count(*)
  FROM pg_catalog.pg_proc p JOIN ns ON ns.oid=p.pronamespace
  WHERE p.prosecdef AND EXISTS
    (SELECT FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) g
     WHERE g.grantee=0 AND g.privilege_type='EXECUTE')
  UNION ALL
  SELECT 7,'Proposed role names already present',count(*) FROM pg_catalog.pg_roles
  WHERE rolname IN ('astir_infra_owner','astir_infra_app')
)
SELECT step, check_name, hits, CASE WHEN hits=0 THEN 'OK' ELSE 'REVIEW' END AS flag
FROM checks ORDER BY step;
