// No external database configuration. Exercise the exact pgAdmin bundles in memory.
const {PGlite}=require('@electric-sql/pglite');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8').replaceAll('\r\n','\n');
const up=read('pgadmin/020_registry.up.sql');
const down=read('pgadmin/020_registry.down.sql');
const verify=read('pgadmin/021_registry.verify.sql');
const dormant=read('roles/011_roles.verify.sql');

async function run(testSystems=false){
 const db=new PGlite();
 const exec=q=>db.exec(q);
 const rows=async q=>(await db.query(q)).rows;
 const scalar=async q=>Object.values((await rows(q))[0])[0];
 const flags=async(q,n)=>{
   await exec('BEGIN READ ONLY');
   try {
     const list=await rows(q);
     assert.equal(list.length,n);
     assert.deepEqual(list.filter(r=>r.flag!=='OK'),[]);
   }finally{await exec('ROLLBACK');}
 };
 const unchanged=async()=>{
   assert.equal(await scalar('SELECT current_user'),'demo_operator');
   assert.equal(await scalar("SELECT pg_has_role('astir_infra_owner','SET,USAGE')"),false);
   assert.equal(await scalar("SELECT has_database_privilege('astir_infra_owner',current_database(),'CREATE')"),false);
   assert.equal(await scalar("SELECT count(*)::int FROM public.assets WHERE id=42"),1);
   assert.equal(await scalar("SELECT current_setting('search_path')"),originalPath);
 };
 let originalPath;
 try{
   console.log(await scalar('SHOW server_version'));
   const dbname=await scalar('SELECT current_database()');
   await exec('CREATE ROLE demo_operator LOGIN CREATEROLE; GRANT CREATE ON DATABASE "'+dbname+'" TO demo_operator; GRANT CREATE ON SCHEMA public TO demo_operator;SET SESSION AUTHORIZATION demo_operator');
   for(const name of ['assets','lines','maintenance_tasks','task_executions','breakdowns','scheduled_maintenance','preventive_packages','preventive_package_assignments','preventive_package_visits','preventive_package_visit_tasks'])
     await exec('CREATE TABLE public.'+name+'(id int)');
   await exec('INSERT INTO public.assets VALUES(42)');
   originalPath=await scalar('SHOW search_path');
   await exec(read('roles/010_roles.up.sql'));
   await flags(dormant,2);
   if(testSystems){
   await exec(up);
   const seed=read('pgadmin/030_systems.up.sql');
   const archive=read('pgadmin/030_systems.archive.sql');
   const badSeed=seed.replace("(5,'Air Conditioning'", "(5,'Heating'");
   assert.notEqual(seed,badSeed);
   await assert.rejects(exec(badSeed),{code:'23505'});
   await unchanged();
   await flags(verify,12);
   await exec(seed);
   await unchanged();
   await flags(verify,12);
   await assert.rejects(exec(seed),/Unexpected registry seed data/);
   await assert.rejects(exec(down),/Registry contains data/);
   if(testSystems==='reader'){
     const setup=read('pgadmin/040_reader.up.sql');
     const check=read('pgadmin/041_reader.verify.sql');
     await exec(setup);
     await flags(check,13);
     assert.equal((await rows(check)).find(r=>r.check_name==='astir_utilities_reader').reader_login,false);
     await unchanged();
     await assert.rejects(exec(setup),/Precondition failed/);
     await exec('ALTER ROLE astir_utilities_reader LOGIN');
     await flags(check,13);
     await exec(`RESET SESSION AUTHORIZATION; SET ROLE astir_infra_owner;
       INSERT INTO infrastructure.locations(name) VALUES ('Demo');
       INSERT INTO infrastructure.assets(system_id,location_id,kind,name,equipment_type)
         SELECT s.id,l.id,'EQUIPMENT','Demo machine','Compressor'
         FROM infrastructure.systems s CROSS JOIN infrastructure.locations l WHERE s.name='Compressed Air';
       INSERT INTO infrastructure.assets(system_id,location_id,kind,name,bounds)
         SELECT s.id,l.id,'AREA','Demo area','Station A'
         FROM infrastructure.systems s CROSS JOIN infrastructure.locations l WHERE s.name='Compressed Air';
       RESET ROLE;`);
     await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_utilities_reader');
     const {systemsSQL}=await import('../utilities.js');
     const list=await rows(systemsSQL);
     assert.equal(list.length,5);
     assert.equal(list[0].name,'Compressed Air');
     assert.equal(list[0].area_count,1);
     assert.equal(list[0].equipment_count,1);
     assert.equal(list[0].location_count,1);
     assert.equal(list[1].location_count,0);
     for(const table of ['public.assets','infrastructure.systems','infrastructure.audit_events'])
       await assert.rejects(exec('SELECT * FROM '+table),{code:'42501'});
     await assert.rejects(exec('CREATE TABLE infrastructure.bad(id int)'),{code:'42501'});
     console.log('PASS restricted reader, 13 checks, exact API query, direct table access denied');
     // Reproduce Render's distinct login and effective role in the disposable database.
     await exec(`RESET SESSION AUTHORIZATION;
       ALTER ROLE demo_operator RENAME TO astircmms_user;
       ALTER ROLE astircmms_user NOLOGIN;
       CREATE ROLE astir_cmms_prod LOGIN;
       GRANT astircmms_user TO astir_cmms_prod WITH INHERIT TRUE, SET TRUE;
       SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user;`);
     const inventory=file=>read('pgadmin/'+file).replace("current_database()<>'astircmms'", "current_database()<>'"+dbname+"'");
     const install=inventory('051_system_view.up.sql');
     const remove=inventory('051_system_view.down.sql');
     const validate=read('pgadmin/052_system_view.verify.sql');
     await flags(check,13);
     await exec(install);
     await flags(validate,14);
     await assert.rejects(exec(install),/Precondition failed/);
     await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_utilities_reader');
     const {systemAssetsSQL}=await import('../utilities.js');
     const inventoryRows=(await db.query(systemAssetsSQL,[list[0].code])).rows;
     assert.equal(inventoryRows.length,2);
     assert.equal(inventoryRows.find(r=>r.kind==='AREA').bounds,'Station A');
     assert.equal(inventoryRows.find(r=>r.kind==='EQUIPMENT').location_name,'Demo');
     assert.equal((await db.query(systemAssetsSQL,[list[1].code])).rows.length,0);
     await assert.rejects(exec('SELECT * FROM infrastructure.assets'),{code:'42501'});
     await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user');
     await exec(remove);
     await flags(check,13);
     assert.equal(await scalar('SELECT count(*)::int FROM public.assets WHERE id=42'),1);
     console.log('PASS rotated login, inventory, reader isolation, duplicate refusal and rollback');
     return;
   }
   await exec(archive);
   await unchanged();
   await flags(verify,12);
   await assert.rejects(exec(archive),/Unexpected registry state/);
   console.log('PASS Utilities seed after partial failure, duplicate refusal, protected down, archive and role restoration');
   return;
   }
   const broken=up.replace('CREATE TABLE infrastructure.assets (','SELECT 1/0; CREATE TABLE infrastructure.assets (');
   assert.notEqual(broken,up);
   await assert.rejects(exec(broken),{code:'22012'});
   await flags(dormant,2);
   await unchanged();
   console.log('PASS failure after partial DDL leaves no schema or temporary membership');
   const drift=up.replace('$payload$;', 'GRANT USAGE ON SCHEMA infrastructure TO astir_infra_app;\n$payload$;');
   assert.notEqual(drift,up);
   await assert.rejects(exec(drift),/Postcondition failed: .*08 no third party object grants/);
   await flags(dormant,2);
   await unchanged();
   console.log('PASS unexpected app access cancels installation at final checks');
   await exec(up);
   await flags(verify,12);
   await unchanged();
   await assert.rejects(exec(up),/Expected no infrastructure schema/);
   await assert.rejects(exec('SET ROLE astir_infra_owner'),{code:'42501'});
   await flags(verify,12);
   console.log('PASS ownership, read-only verification, duplicate guard, creator rights restored');
   await exec(down);
   await unchanged();
   await flags(dormant,2);
   console.log('PASS empty removal retains dormant roles');
   await exec(up);
   await exec("RESET SESSION AUTHORIZATION; SET ROLE astir_infra_owner; INSERT INTO infrastructure.locations(name) VALUES('Air Station'); RESET ROLE; SET SESSION AUTHORIZATION demo_operator");
   await assert.rejects(exec(down),/Registry contains data/);
   await flags(verify,12);
   await unchanged();
   await exec('RESET SESSION AUTHORIZATION');
   assert.equal(await scalar('SELECT count(*)::int FROM infrastructure.locations'),1);
   console.log('PASS populated rollback refused, data and original grants retained');
 }finally{await db.close();}
}
run().then(()=>run(true)).then(()=>run('reader')).catch(e=>{console.error(e.message,e.code,e.hint,e.where?.slice(-500),e.position);process.exitCode=1;});
