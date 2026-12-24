// Build single-statement pgAdmin files from the reviewed registry and role checks.
// This tool only reads and writes local files. It does not open a database.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const read = file => fs.readFileSync(path.join(__dirname, '..', file),'utf8').replaceAll('\r\n','\n').trim();
const output = (file, sql) => {
  sql = sql.replace(/^[ \t]+$/gm, '');
  const name = path.join(__dirname, file);
  if (process.argv.includes('--check')) assert.equal(read('pgadmin/'+file), sql.trim(), file+' is stale');
  else fs.writeFileSync(name, sql.trim()+'\n');
};

const original = read('roles/011_roles.verify.sql');
const roleChecks = original.slice(original.indexOf('WITH wanted'), original.indexOf('SELECT *, CASE WHEN NOT present'));
assert.ok(roleChecks.startsWith('WITH wanted') && roleChecks.trim().endsWith(')'));
const roles = roleChecks + `SELECT role_name AS check_name, coalesce(present AND identity_ok AND NOT login_enabled
    AND NOT elevated_or_changed AND admin_only AND NOT can_create
    AND public_objects=0 AND definer_routines=0,false) AS passed
FROM checks`;
const registry = `WITH ns AS (
  SELECT n.oid, n.nspowner, n.nspacl FROM pg_catalog.pg_namespace n WHERE n.nspname='infrastructure'
), objects AS (
  SELECT c.* FROM pg_catalog.pg_class c JOIN ns ON c.relnamespace=ns.oid
), routines AS (
  SELECT p.* FROM pg_catalog.pg_proc p JOIN ns ON p.pronamespace=ns.oid
), owners AS (
  SELECT (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='astir_infra_owner') AS owner_id,
         (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='astir_infra_app') AS app_id
), checks(check_name,passed) AS (VALUES
 ('01 schema and marker', EXISTS (
    SELECT FROM ns, owners WHERE nspowner=owner_id
      AND pg_catalog.obj_description(ns.oid,'pg_namespace')='ASTIR CMMS registry 001')),
 ('02 five registry tables', (SELECT array_agg(relname::text ORDER BY relname::text COLLATE "C")
    FROM objects WHERE relkind='r')=ARRAY['assets','audit_events','categories','locations','systems']),
 ('03 four sequences', (SELECT array_agg(relname::text ORDER BY relname::text COLLATE "C")
    FROM objects WHERE relkind='S')=ARRAY['area_no','location_no','machine_no','system_no']),
 ('04 four functions', (SELECT array_agg(proname::text ORDER BY proname::text COLLATE "C")
    FROM routines)=ARRAY['log_change','name_key','prepare_record','reject_change']),
 ('05 object ownership', EXISTS (SELECT FROM ns)
    AND NOT EXISTS (SELECT FROM objects,owners WHERE relowner IS DISTINCT FROM owner_id)
    AND NOT EXISTS (SELECT FROM routines,owners WHERE proowner IS DISTINCT FROM owner_id)),
 ('06 thirteen enabled triggers', (SELECT count(*) FROM pg_catalog.pg_trigger t
    JOIN objects o ON o.oid=t.tgrelid WHERE NOT t.tgisinternal AND t.tgenabled='O')=13),
 ('07 foreign keys stay inside', EXISTS (SELECT FROM ns) AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_constraint k WHERE k.contype='f'
    AND ((k.conrelid IN (SELECT oid FROM objects)) <> (k.confrelid IN (SELECT oid FROM objects))))),
 ('08 no third party object grants', EXISTS (SELECT FROM ns)
    AND NOT EXISTS (SELECT FROM ns, LATERAL pg_catalog.aclexplode(coalesce(nspacl,pg_catalog.acldefault('n',nspowner))) g WHERE g.grantee<>nspowner)
    AND NOT EXISTS (SELECT FROM objects o, LATERAL pg_catalog.aclexplode(o.relacl) g WHERE g.grantee<>o.relowner)
    AND NOT EXISTS (SELECT FROM routines p, LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) g WHERE g.grantee<>p.proowner)),
 ('09 app has no schema access', EXISTS (SELECT FROM ns, owners WHERE app_id IS NOT NULL
    AND NOT pg_catalog.has_schema_privilege(app_id,ns.oid,'USAGE,CREATE'))),
 ('10 creator cannot assume or inherit owner', EXISTS (SELECT FROM owners WHERE owner_id IS NOT NULL
    AND NOT pg_catalog.pg_has_role(session_user,owner_id,'SET,USAGE')))
)
SELECT check_name, coalesce(passed,false) AS passed FROM checks`;
const verification = `SELECT * FROM (
${roles}
) AS role_results
UNION ALL SELECT * FROM (
${registry}
) AS registry_results`;

function guard(query, message) {
  return `SELECT string_agg(check_name, ', ') INTO failures
  FROM (
${query}
  ) AS results WHERE NOT passed;
  IF failures IS NOT NULL THEN
    RAISE EXCEPTION '${message}: %', failures;
  END IF;`;
}

function migration(direction) {
  const raw = read('migrations/001_registry.'+direction+'.sql');
  const boundary = "SET LOCAL statement_timeout = '30s';";
  assert.ok(raw.includes(boundary) && raw.endsWith('COMMIT;'));
  const sql = raw.split(boundary)[1].slice(0,-7).trim();
  assert.ok(!sql.includes('$payload$') && !sql.includes('$install$'));
  if(direction==='down') return sql;
  assert.ok(sql.startsWith('CREATE SCHEMA infrastructure;'));
  return sql.slice('CREATE SCHEMA infrastructure;'.length).trim();
}

const absent = `IF to_regnamespace('infrastructure') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected no infrastructure schema';
  END IF;`;
const seedCheck = `IF (SELECT count(*) FROM infrastructure.categories)<>2
     OR NOT EXISTS (SELECT FROM infrastructure.categories WHERE code='UTILITIES' AND archived_at IS NULL)
     OR NOT EXISTS (SELECT FROM infrastructure.categories WHERE code='FACILITIES_FIRE' AND archived_at IS NOT NULL)
     OR EXISTS (SELECT FROM infrastructure.systems) OR EXISTS (SELECT FROM infrastructure.locations)
     OR EXISTS (SELECT FROM infrastructure.assets) OR EXISTS (SELECT FROM infrastructure.audit_events) THEN
    RAISE EXCEPTION 'Unexpected registry seed data';
  END IF;`;

function bundle(up, systemsStep) {
  const remove = !up && !systemsStep;
  return `-- GENERATED by pgadmin/build.cjs. Run only after separate authorization.
-- ${systemsStep?.title || (up?'INSTALL registry 001':'REMOVE empty registry 001 ONLY')}. Execute the entire DO in a fresh pgAdmin Query Tool, Auto-commit ON.
-- One atomic statement, including the temporary SET membership. No database CREATE grant.
DO $install$
DECLARE
  failures text;
BEGIN
  PERFORM pg_catalog.set_config('search_path','pg_catalog',true);
  PERFORM set_config('lock_timeout','3s',true);
  IF ${systemsStep?.rotated ? "(current_user<>'astircmms_user' OR session_user<>'astir_cmms_prod' OR current_database()<>'astircmms')" : "current_user<>session_user"} OR NOT EXISTS (
       SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
     OR NOT has_database_privilege(current_database(),'CREATE')
     OR EXISTS (SELECT FROM pg_event_trigger WHERE evtenabled<>'D')
     OR EXISTS (SELECT FROM pg_default_acl WHERE defaclrole='astir_infra_owner'::regrole)
     OR (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace
         AND relkind IN ('r','p') AND relname IN ('assets','lines','maintenance_tasks',
           'task_executions','breakdowns','scheduled_maintenance','preventive_packages',
           'preventive_package_assignments','preventive_package_visits','preventive_package_visit_tasks'))<>10
  THEN
    RAISE EXCEPTION 'Target, role, default privileges or event triggers differ from the approved setup';
  END IF;
  ${up?absent:''}
  ${guard(systemsStep?.pre || (up?roles:verification),'Precondition failed')}

  -- Keep the original admin-only grant intact. Remove only our separate, self-issued grant.
  ${systemsStep?.before || ''}GRANT astir_infra_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  ${up?'CREATE SCHEMA infrastructure AUTHORIZATION astir_infra_owner;':''}
  SET LOCAL ROLE astir_infra_owner;
  IF current_user<>'astir_infra_owner' THEN RAISE EXCEPTION 'Owner switch failed'; END IF;
  EXECUTE $payload$
${systemsStep?.sql || migration(up?'up':'down')}
$payload$;
  ${up?seedCheck:''}
  SET LOCAL ROLE ${systemsStep?.rotated ? 'astircmms_user' : 'NONE'};
  IF current_user<>${systemsStep?.rotated ? "'astircmms_user'" : 'session_user'} THEN RAISE EXCEPTION 'Session identity not restored'; END IF;
  REVOKE astir_infra_owner FROM CURRENT_USER GRANTED BY CURRENT_USER RESTRICT;
  ${remove?absent:(systemsStep?.cleanup || '')}
  ${guard(systemsStep?.after || (remove?roles:verification),'Postcondition failed')}
END
$install$;`;
}
output('020_registry.up.sql',bundle(true));
output('020_registry.down.sql',bundle(false));
output('021_registry.verify.sql',`-- Read-only. Same creator login, immediately after 020 up. Expect 12 OK rows.
-- Initial seed data are checked as the owner inside 020, not read by this statement.
SELECT check_name, CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${verification}
) AS results ORDER BY check_name;`);

// Keep the initial inventory separate from the schema installation.
for (const archive of [false,true]) {
  const action = archive ? 'ARCHIVE' : 'CREATE';
  const sql = `DO $systems$
DECLARE
  utility_id uuid;
  item record;
  saved infrastructure.systems%ROWTYPE;
  report text := '';
BEGIN
  LOCK TABLE infrastructure.categories, infrastructure.systems, infrastructure.locations,
    infrastructure.assets, infrastructure.audit_events IN SHARE ROW EXCLUSIVE MODE;
  ${archive ? '' : seedCheck}
  SELECT id INTO STRICT utility_id FROM infrastructure.categories
    WHERE code='UTILITIES' AND archived_at IS NULL;
  IF (SELECT count(*) FROM infrastructure.systems)<>${archive?5:0}
    OR (SELECT count(*) FROM infrastructure.audit_events)<>${archive?5:0}
    OR EXISTS (SELECT FROM infrastructure.assets) OR EXISTS (SELECT FROM infrastructure.locations)
  THEN RAISE EXCEPTION 'Unexpected registry state. Stop and review.'; END IF;
  PERFORM set_config('infrastructure.actor_ref',session_user::text,true);
  FOR item IN SELECT * FROM (VALUES
    (1,'Compressed Air','Αεροσυμπιεστές, ξηραντές και δίκτυο πεπιεσμένου αέρα'),
    (2,'Industrial Cooling','Κεντρικά chillers για την ψύξη της παραγωγής'),
    (3,'Heating','Θέρμανση και καυστήρας φυσικού αερίου'),
    (4,'Natural Gas','Δίκτυο διανομής φυσικού αερίου'),
    (5,'Air Conditioning','Κλιματισμός γραφείων')
  ) AS plan(position_no,name,description) ORDER BY position_no LOOP
    ${archive ? `UPDATE infrastructure.systems s SET archived_at=transaction_timestamp()
      WHERE s.category_id=utility_id AND s.name=item.name AND s.description=item.description
        AND s.archived_at IS NULL AND EXISTS (
          SELECT FROM infrastructure.audit_events e WHERE e.entity_type='systems'
          AND e.entity_id=s.id AND e.action='CREATE' AND e.changes->'after'=to_jsonb(s))
      RETURNING * INTO STRICT saved;` : `INSERT INTO infrastructure.systems(category_id,name,description)
      VALUES(utility_id,item.name,item.description) RETURNING * INTO STRICT saved;`}
    IF saved.code !~ '^U-SYS-[0-9]{3,}$' OR NOT EXISTS (
      SELECT FROM infrastructure.audit_events e WHERE e.entity_type='systems'
        AND e.entity_id=saved.id AND e.action='${action}' AND e.actor_ref=session_user::text
        AND e.changes->'after'=to_jsonb(saved))
    THEN RAISE EXCEPTION 'Code or audit check failed for %',item.name; END IF;
    report := report || format(E'\\n%s  %s',saved.code,saved.name);
  END LOOP;
  IF (SELECT count(*) FROM infrastructure.systems WHERE category_id=utility_id
      AND archived_at IS ${archive?'NOT ':''}NULL)<>5
    OR (SELECT count(*) FROM infrastructure.audit_events)<>${archive?10:5}
  THEN RAISE EXCEPTION 'Final system or audit count failed'; END IF;
  RAISE NOTICE '${action} verified for five Utilities systems. Check final DO success.%',report;
END
$systems$;`;
  output(archive?'030_systems.archive.sql':'030_systems.up.sql',
    bundle(false,{title:action+' five initial Utilities systems',sql}));
}
require('./reader.cjs')({roleChecks,verification,bundle,output});
