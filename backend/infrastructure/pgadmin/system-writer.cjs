// The writer can execute one fixed operation. No table or sequence grants.
module.exports = ({bundle,output,previous}) => {
  const role='astir_utilities_writer';
  const signature='infrastructure.save_utility_system(text,text,text,text,text,text)';
  const start=previous.indexOf("WITH wanted(role_name) AS (VALUES ('astir_utilities_reader'))");
  const end=previous.indexOf('SELECT role_name, coalesce',start);
  if(start<0||end<0) throw Error('Missing reader checks');
  const identity=previous.slice(start,end).replace('astir_utilities_reader',role).replace('ASTIR reader v1','ASTIR writer v1');
  const after=previous.replace('04 four functions','04 five functions')
    .replace("'reject_change']","'reject_change','save_utility_system']")
    .replace('08 only intended reader and inspector grants','08 only intended registry grants')
    .replace("'astir_infra_inspector'::regrole) AND g.privilege_type='USAGE'",`'astir_infra_inspector'::regrole,'${role}'::regrole) AND g.privilege_type='USAGE'`)
    .replace('g.grantee<>p.proowner',`g.grantee<>p.proowner AND NOT
      (p.proname='save_utility_system' AND g.grantee='${role}'::regrole
       AND g.privilege_type='EXECUTE' AND NOT g.is_grantable)`)
    + `
UNION ALL SELECT * FROM (
${identity}
SELECT role_name, coalesce(present AND identity_ok AND admin_only AND NOT elevated_or_changed
 AND NOT can_create AND public_objects=0 AND definer_routines=0
 AND has_database_privilege('${role}',current_database(),'CONNECT')
 AND has_schema_privilege('${role}','infrastructure','USAGE')
 AND NOT has_schema_privilege('${role}','infrastructure','CREATE')
 AND EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='infrastructure'::regnamespace
    AND p.proname='save_utility_system' AND p.proargtypes='25 25 25 25 25 25'::oidvector
    AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    AND has_function_privilege('${role}',p.oid,'EXECUTE'))
 AND NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
   AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
     has_table_privilege('${role}',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
     OR has_any_column_privilege('${role}',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
   WHEN c.relkind='S' THEN has_sequence_privilege('${role}',c.oid,'USAGE,SELECT,UPDATE')
   ELSE false END),false) FROM checks
) AS writer_result`;
  const before=`CREATE ROLE ${role} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB
    NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
  EXECUTE format('COMMENT ON ROLE ${role} IS %L',
    format('ASTIR writer v1 db=%s creator=%s role=%s',
      (SELECT oid FROM pg_database WHERE datname=current_database()),
      current_user::regrole::oid, '${role}'::regrole::oid));
  `;
  const sql=`CREATE FUNCTION infrastructure.save_utility_system(
  target_code text, new_name text, new_description text, old_name text, old_description text, actor text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $save$
DECLARE
  category uuid;
  saved text;
BEGIN
  IF session_user <> '${role}' OR actor IS NULL OR actor !~ '^technician:[0-9]{1,20}$'
    THEN RAISE EXCEPTION 'Invalid writer' USING ERRCODE='42501'; END IF;
  new_name := btrim(regexp_replace(new_name,'[[:space:]]+',' ','g'));
  new_description := nullif(btrim(new_description),'');
  IF new_name IS NULL OR length(new_name) NOT BETWEEN 1 AND 160 OR length(new_description)>2000
    THEN RAISE EXCEPTION 'Invalid fields' USING ERRCODE='22023'; END IF;
  SELECT id INTO STRICT category FROM infrastructure.categories
    WHERE code='UTILITIES' AND archived_at IS NULL FOR SHARE;
  PERFORM set_config('infrastructure.actor_ref',actor,true);
  IF target_code IS NULL THEN
    INSERT INTO infrastructure.systems(category_id,name,description)
      VALUES(category,new_name,new_description) RETURNING code INTO saved;
  ELSE
    UPDATE infrastructure.systems SET name=new_name,description=new_description
      WHERE category_id=category AND code=target_code AND archived_at IS NULL
        AND name=old_name AND description IS NOT DISTINCT FROM old_description
        AND (name,description) IS DISTINCT FROM (new_name,new_description)
      RETURNING code INTO saved;
    IF NOT FOUND THEN RAISE EXCEPTION 'Refresh required' USING ERRCODE='P5201'; END IF;
  END IF;
  RETURN saved;
END
$save$;
REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;
GRANT USAGE ON SCHEMA infrastructure TO ${role};
GRANT EXECUTE ON FUNCTION ${signature} TO ${role};`;
  output('055_system_writer.up.sql',bundle(false,{title:'Install NOLOGIN system writer',rotated:true,pre:previous,before,sql,after}));
  output('056_system_writer.verify.sql',`-- Run with the production login after 055. Expect 16 OK.
SELECT check_name, CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag,
 CASE WHEN check_name='${role}' THEN (SELECT rolcanlogin FROM pg_roles WHERE rolname='${role}') END AS writer_login
FROM (
${after}
) AS results ORDER BY check_name;`);
  output('055_system_writer.down.sql',bundle(false,{
    title:'Remove writer after disabling writes and draining sessions. Keep records and audit history',
    rotated:true,pre:after,
    before:`IF EXISTS (SELECT FROM pg_stat_activity WHERE usesysid='${role}'::regrole) THEN
    RAISE EXCEPTION 'Disconnect writer first';
  END IF;
  `,
    sql:`DROP FUNCTION ${signature} RESTRICT;
REVOKE USAGE ON SCHEMA infrastructure FROM ${role} RESTRICT;`,
    cleanup:`DROP ROLE ${role};`,after:previous
  }));
  require('./mapping.cjs')({bundle,output,previous:after});
};
