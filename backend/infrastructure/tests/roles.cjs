// In-memory only. All identities and CMMS tables here are synthetic.
const {PGlite} = require('@electric-sql/pglite');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file),'utf8');
const up = read('roles/010_roles.up.sql');
const down = read('roles/010_roles.down.sql');
const check = read('roles/011_roles.verify.sql');

async function run(){
  const db = new PGlite();
  const exec = sql => db.exec(sql);
  const rows = async sql => (await db.query(sql)).rows;
  const verify = async () => {
    await exec('BEGIN READ ONLY');
    try {return (await rows(check)).map(r=>r.flag);}
    finally {await exec('ROLLBACK');}
  };
  const denied = async (q,code='P0001')=>assert.rejects(exec(q),{code});
  const missing = ['MISSING','MISSING'];
  const ok = ['OK','OK'];
  try {
    console.log((await rows('SHOW server_version'))[0]);
    await exec("CREATE ROLE demo_operator LOGIN CREATEROLE; GRANT CREATE ON SCHEMA public TO demo_operator; SET SESSION AUTHORIZATION demo_operator");
    await denied(up);
    for(const t of ['assets','lines','maintenance_tasks','task_executions','breakdowns','scheduled_maintenance','preventive_packages','preventive_package_assignments','preventive_package_visits','preventive_package_visit_tasks']){
      await exec('CREATE TABLE public.'+t+' (id integer)');
    }
    await exec("INSERT INTO public.assets VALUES(42); SET createrole_self_grant='inherit,set'");
    assert.deepEqual(await verify(),missing);
    await exec('GRANT SELECT(id) ON public.assets TO PUBLIC');
    await denied(up);
    assert.deepEqual(await verify(),missing);
    await exec('REVOKE SELECT(id) ON public.assets FROM PUBLIC');
    await exec(up);
    assert.deepEqual(await verify(),ok);
    await denied(up);
    await denied('SET ROLE astir_infra_owner','42501');
    await denied('SET ROLE astir_infra_app','42501');
    await exec(down);
    assert.deepEqual(await verify(),missing);
    console.log('PASS target guard, column leak rollback, dormant roles, no SET ROLE, clean reversal');
    await exec(up);
    await exec('ALTER ROLE astir_infra_app LOGIN');
    assert.deepEqual(await verify(),['REVIEW','OK']);
    await denied(down);
    await exec('ALTER ROLE astir_infra_app NOLOGIN; GRANT SELECT ON public.assets TO astir_infra_owner');
    assert.deepEqual(await verify(),['OK','REVIEW']);
    await denied(down,'2BP01');
    await exec('REVOKE SELECT ON public.assets FROM astir_infra_owner');
    assert.deepEqual(await verify(),ok);
    console.log('PASS altered role, explicit Production access, dependent grant refusal');
    // Simulate a later, separately approved bootstrap only inside this test.
    await exec('RESET SESSION AUTHORIZATION');
    await exec('GRANT CREATE ON DATABASE "'+(await rows('SELECT current_database() AS name'))[0].name+'" TO astir_infra_owner; SET ROLE astir_infra_owner');
    await exec(read('migrations/001_registry.up.sql'));
    await exec('RESET ROLE; SET ROLE astir_infra_app');
    await denied('SELECT * FROM public.assets','42501');
    await denied('SELECT * FROM infrastructure.assets','42501');
    await exec('RESET ROLE; SET SESSION AUTHORIZATION demo_operator');
    await denied(down);
    assert.deepEqual(await rows('SELECT * FROM public.assets'),[{id:42}]);
    console.log('PASS future owner installation, app cannot read either registry, rollback refused after schema creation');
  } finally {await db.close();}
}
run().catch(e=>{console.error(e.message,e.code,e.detail,e.where,e.stack?.slice(0,600));process.exitCode=1;});
