// The only new grants are schema USAGE and SELECT on a filtered owner view.
module.exports = ({roleChecks,verification,bundle,output}) => {
  const role = "'astir_utilities_reader'::regrole";
  const updated = verification
    .replace("08 no third party object grants","08 only intended reader grants")
    .replace("g.grantee<>nspowner",`g.grantee<>nspowner AND NOT
      (g.grantee=${role} AND g.privilege_type='USAGE' AND NOT g.is_grantable)`)
    .replace("g.grantee<>o.relowner",`g.grantee<>o.relowner AND NOT
      (o.relkind='v' AND o.relname='utility_systems' AND g.grantee=${role}
        AND g.privilege_type='SELECT' AND NOT g.is_grantable)`);
  const reader = roleChecks
    .replace("('astir_infra_owner'),('astir_infra_app')","('astir_utilities_reader')")
    .replace('ASTIR dormant roles v1','ASTIR reader v1')
    .replace('r.rolconnlimit<>-1','r.rolconnlimit<>2');
  const after = updated + `
UNION ALL SELECT * FROM (
${reader}
SELECT role_name, coalesce(present AND identity_ok AND NOT elevated_or_changed AND admin_only
  AND NOT can_create AND public_objects=0 AND definer_routines=0
  AND has_schema_privilege(${role},'infrastructure','USAGE')
  AND has_table_privilege(${role},(SELECT oid FROM pg_catalog.pg_class WHERE
      relnamespace='infrastructure'::regnamespace AND relname='utility_systems' AND relkind='v'),'SELECT')
  AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
    AND c.relkind IN ('r','p','v','m','f') AND c.relname <> 'utility_systems'
    AND has_any_column_privilege(${role},c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
  ),false) FROM checks
) AS reader_result`;
  const before = `PERFORM set_config('createrole_self_grant','',true);
  CREATE ROLE astir_utilities_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB
    NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
  EXECUTE format('COMMENT ON ROLE astir_utilities_reader IS %L',
    format('ASTIR reader v1 db=%s creator=%s role=%s',
      (SELECT oid FROM pg_database WHERE datname=current_database()),
      current_user::regrole::oid, ${role}::oid));
  `;
  const sql = `CREATE VIEW infrastructure.utility_systems WITH (security_barrier=true) AS
SELECT s.code,s.name,s.description,
       (count(a.id) FILTER (WHERE a.kind='EQUIPMENT'))::integer AS equipment_count,
       (count(a.id) FILTER (WHERE a.kind='AREA'))::integer AS area_count,
       count(DISTINCT a.location_id)::integer AS location_count
FROM infrastructure.systems s
JOIN infrastructure.categories c ON c.id=s.category_id
LEFT JOIN infrastructure.assets a ON a.system_id=s.id AND a.archived_at IS NULL
WHERE c.code='UTILITIES' AND c.archived_at IS NULL AND s.archived_at IS NULL
GROUP BY s.id;
GRANT USAGE ON SCHEMA infrastructure TO astir_utilities_reader;
GRANT SELECT ON infrastructure.utility_systems TO astir_utilities_reader;
DO $check$
BEGIN
  IF (SELECT count(*) FROM infrastructure.utility_systems) <> 5 THEN
    RAISE EXCEPTION 'Expected five active utility systems';
  END IF;
END
$check$;`;
  output('040_reader.up.sql',bundle(false,{title:'Provision NOLOGIN reader and Utilities view',before,sql,after}));
  output('041_reader.verify.sql',`-- Read only. Use after 040 instead of 021. Expect 13 OK rows.
SELECT check_name, CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag,
  CASE WHEN check_name='astir_utilities_reader' THEN
    (SELECT rolcanlogin FROM pg_catalog.pg_roles WHERE rolname='astir_utilities_reader')
  END AS reader_login FROM (
${after}
) AS results ORDER BY check_name;`);
  require('./system-view.cjs')({bundle, output, previous:after});
};
