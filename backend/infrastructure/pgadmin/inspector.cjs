// Phase 5.1A. No passwords in the generated SQL. Login is enabled separately.
module.exports = ({bundle,output,previous}) => {
  const role = 'astir_infra_inspector';
  const names = ['assets','audit_events','categories','locations','systems','utility_systems','utility_assets'];
  const list = names.map(n=>'infrastructure.'+n).join(', ');
  const allowed = names.map(n=>"'"+n+"'").join(',');
  const start = previous.indexOf("WITH wanted(role_name) AS (VALUES ('astir_utilities_reader'))");
  const end = previous.indexOf('SELECT role_name, coalesce',start);
  if(start<0 || end<0) throw Error('Missing reader checks');
  const identity = previous.slice(start,end)
    .replace('astir_utilities_reader',role)
    .replace('ASTIR reader v1','ASTIR inspector v1')
    .replace('r.rolconnlimit<>2','r.rolconnlimit<>4')
    .replace('OR EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid)',
      `OR (SELECT count(*) FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid)<>1
      OR NOT EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid
        AND setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database())
        AND setconfig=ARRAY['search_path=pg_catalog, infrastructure'])`);
  const after = previous
    .replace('08 only intended reader grants','08 only intended reader and inspector grants')
    .replace("g.grantee='astir_utilities_reader'::regrole AND g.privilege_type='USAGE'",
      `g.grantee IN ('astir_utilities_reader'::regrole,'${role}'::regrole) AND g.privilege_type='USAGE'`)
    .replace('g.grantee<>o.relowner AND NOT',`g.grantee<>o.relowner AND NOT
      (o.relname IN (${allowed}) AND g.grantee='${role}'::regrole
        AND g.privilege_type='SELECT' AND NOT g.is_grantable) AND NOT`)
    + `
UNION ALL SELECT * FROM (
${identity}
SELECT role_name, coalesce(present AND identity_ok AND admin_only AND NOT elevated_or_changed
  AND NOT can_create AND public_objects=0 AND definer_routines=0
  AND has_database_privilege('${role}',current_database(),'CONNECT')
  AND has_schema_privilege('${role}','infrastructure','USAGE')
  AND NOT has_schema_privilege('${role}','infrastructure','CREATE')
  AND NOT has_schema_privilege('astircmms_user','infrastructure','USAGE,CREATE')
  AND NOT has_schema_privilege('astir_cmms_prod','infrastructure','USAGE,CREATE')
  AND (SELECT count(*) FROM pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
    AND c.relname IN (${allowed}) AND c.relkind IN ('r','v')
    AND has_table_privilege('${role}',c.oid,'SELECT'))=7
  AND NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
    AND CASE WHEN c.relkind IN ('r','v','m','p','f') THEN
      has_table_privilege('${role}',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_any_column_privilege('${role}',c.oid,'INSERT,UPDATE,REFERENCES')
      OR (c.relname NOT IN (${allowed}) AND has_any_column_privilege('${role}',c.oid,'SELECT'))
    WHEN c.relkind='S' THEN has_sequence_privilege('${role}',c.oid,'SELECT,USAGE,UPDATE')
    ELSE false END)
  AND NOT EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='infrastructure'::regnamespace
    AND p.prosecdef AND has_function_privilege('${role}',p.oid,'EXECUTE')),false)
FROM checks
) AS inspector_result`;
  const before = `IF EXISTS (SELECT FROM pg_roles WHERE rolname='${role}') THEN
    RAISE EXCEPTION 'Inspector role already exists';
  END IF;
  CREATE ROLE ${role} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB
    NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
  EXECUTE format('COMMENT ON ROLE ${role} IS %L',
    format('ASTIR inspector v1 db=%s creator=%s role=%s',
      (SELECT oid FROM pg_database WHERE datname=current_database()),
      current_user::regrole::oid, '${role}'::regrole::oid));
  EXECUTE format('ALTER ROLE ${role} IN DATABASE %I SET search_path TO pg_catalog, infrastructure', current_database());
  `;
  output('053_inspector.up.sql',bundle(false,{
    title:'Create personal read-only inspector (NOLOGIN)',rotated:true,pre:previous,before,
    sql:`GRANT USAGE ON SCHEMA infrastructure TO ${role};
GRANT SELECT ON ${list} TO ${role};`,after
  }));
  output('054_inspector.verify.sql',`-- Run as the original effective creator, not the inspector. Expect 15 OK.
SELECT check_name, CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag,
  CASE WHEN check_name='${role}' THEN (SELECT rolcanlogin FROM pg_roles WHERE rolname='${role}') END AS inspector_login
FROM (
${after}
) AS results ORDER BY check_name;`);
  output('053_inspector.down.sql',bundle(false,{
    title:'Remove this inspector only after disconnecting it',rotated:true,pre:after,
    before:`IF EXISTS (SELECT FROM pg_stat_activity WHERE usesysid='${role}'::regrole) THEN
    RAISE EXCEPTION 'Disconnect inspector sessions first';
  END IF;
  `,
    sql:`REVOKE SELECT ON ${list} FROM ${role} RESTRICT;
REVOKE USAGE ON SCHEMA infrastructure FROM ${role} RESTRICT;`,
    cleanup:`DROP ROLE ${role};`,after:previous
  }));
  require('./system-writer.cjs')({bundle,output,previous:after});
};
