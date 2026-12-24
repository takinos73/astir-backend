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
   if(testSystems==='reader'||testSystems==='mapping'){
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
     const inspector=inventory('053_inspector.up.sql');
     const inspectCheck=inventory('054_inspector.verify.sql');
     const undoInspector=inventory('053_inspector.down.sql');
     await assert.rejects(exec(inspector.replace('GRANT SELECT ON','GRANT UPDATE, SELECT ON')),/Postcondition failed/);
     await flags(validate,14);
     await exec(inspector);
     await flags(inspectCheck,15);
     assert.equal((await rows(inspectCheck)).find(r=>r.check_name==='astir_infra_inspector').inspector_login,false);
     await assert.rejects(exec(inspector),/Precondition failed|already exists/);
     await exec('ALTER ROLE astir_infra_inspector LOGIN');
     await flags(inspectCheck,15);
     await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_infra_inspector; SET search_path TO pg_catalog, infrastructure');
     for(const name of ['assets','systems','audit_events','categories','locations','utility_systems','utility_assets'])
       await exec('SELECT * FROM '+name+' LIMIT 1');
     for(const query of ['SELECT * FROM public.assets','DELETE FROM systems WHERE false','UPDATE assets SET name=name WHERE false','CREATE TABLE infrastructure.bad(id int)','SET ROLE astir_infra_owner'])
       await assert.rejects(exec(query),{code:'42501'});
     await exec('RESET search_path; RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user');
     const writer=inventory('055_system_writer.up.sql');
     const writerCheck=inventory('056_system_writer.verify.sql');
     await exec(writer);
     await flags(writerCheck,16);
     assert.equal((await rows(writerCheck)).find(r=>r.check_name==='astir_utilities_writer').writer_login,false);
     await exec('ALTER ROLE astir_utilities_writer LOGIN');
     await flags(writerCheck,16);
     if(testSystems==='mapping'){
       const up=inventory('057_mapping.up.sql'), down=inventory('057_mapping.down.sql');
       const verify=inventory('058_mapping.verify.sql');
       const admin='RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user';
       const asRole=role=>exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION '+role);
       const preflight=async expected=>{
         await asRole('astir_infra_inspector');
         await exec('BEGIN READ ONLY');
         const sql=inventory('057_mapping.preflight.sql').replace("current_database()='astircmms'","current_database()='"+dbname+"'");
         assert.equal((await rows(sql))[0].flag,expected);
         await exec('ROLLBACK');
         await exec(admin);
       };
       const {mappingSQL,applyMappingSQL}=await import('../mapping.js');
       const system=list[0].code,otherSystem=list[3].code;
       const apply=async(op,data,code=system)=>(await db.query(applyMappingSQL,[code,op,data,'technician:42'])).rows[0].code;
       await preflight('REVIEW');
       await assert.rejects(exec(up),{code:'23503'});
       await flags(writerCheck,16);
       await exec("RESET SESSION AUTHORIZATION; SET ROLE astir_infra_owner; UPDATE infrastructure.assets SET archived_at=now() WHERE kind='EQUIPMENT'; UPDATE infrastructure.assets SET archived_at=now() WHERE kind='AREA'; RESET ROLE");
       await exec(admin);
       await preflight('OK');
       await exec(up);
       await preflight('REVIEW');
       await flags(verify,18);
       await exec(down);
       await flags(writerCheck,16);
       await exec(up);
       await exec('RESET SESSION AUTHORIZATION; SET ROLE astir_infra_owner');
       await assert.rejects(exec(`INSERT INTO infrastructure.assets(system_id,location_id,kind,name,bounds)
         SELECT s.id,l.id,'AREA','Unapproved','X' FROM infrastructure.systems s CROSS JOIN infrastructure.locations l
         WHERE s.name='Compressed Air' LIMIT 1`),{code:'23503'});
       for(const role of ['astir_infra_inspector','astir_utilities_reader']){
         await asRole(role);
         await assert.rejects(apply('LOCATION',{name:'Blocked'}),{code:'42501'});
       }
       await asRole('astir_utilities_writer');
       await assert.rejects(exec("SELECT * FROM infrastructure.system_locations"),{code:'42501'});
       const air=await apply('LOCATION',{name:'Air Station'});
       const litho=await apply('LOCATION',{name:'Litho'});
       const area={location:litho,name:'Network',bounds:'In to out'};
       await assert.rejects(apply('AREA',area),{code:'P5301'});
       const links=(previous,locations,system)=>apply('LINKS',{previous,locations},system);
       await links([],[air,litho]);
       await links([],[litho],otherSystem);
       await assert.rejects(links([],[air]),{code:'P5201'});
       await links([air,litho],[litho]);
       await links([litho],[air,litho]);
       const zone=await apply('AREA',area);
       const equipment={name:'DSDX',location:air,equipmentType:'Compressor'};
       await assert.rejects(apply('EQUIPMENT',{...equipment,area:zone}),{code:'P5301'});
       await apply('EQUIPMENT',equipment);
       await assert.rejects(links([air,litho],[air]),{code:'23503'});
       await assert.rejects(links([air,litho],[litho]),{code:'23503'});
       await asRole('astir_utilities_reader');
       const snapshot=(await rows(mappingSQL))[0];
       const first=snapshot.systems[system];
       assert.equal(first.links[air].equipment,1);
       assert.equal(first.links[litho].areas,1);
       assert.equal(first.history.filter(h=>h.actor_ref==='technician:42').length,6);
       assert.equal(first.history.filter(h=>h.entity_type==='system_locations').length,4);
       assert.ok(snapshot.systems[otherSystem].links[litho]);
       await exec(admin);
       const setup54=inventory('059_inventory.up.sql'),check54=inventory('060_inventory.verify.sql');
       const {manageSQL,inventorySQL,iconsSQL}=await import('../mapping.js');
       const manage=async(op,data,code=system)=>(await db.query(manageSQL,[code,op,data,'technician:42'])).rows[0].code;
       await exec(setup54);
       await flags(check54,20);
       await assert.rejects(exec(setup54),/Precondition failed/);
       for(const role of ['astir_infra_inspector','astir_utilities_reader']){
         await asRole(role);
         await assert.rejects(manage('ARCHIVE',{}),{code:'42501'});
       }
       const itemVersion=async code=>{
         await asRole('astir_utilities_reader');
         const item=(await db.query(inventorySQL,[system])).rows.find(r=>r.code===code);
         await asRole('astir_utilities_writer');
         return {code,revision:item.revision};
       };
       const original=(await rows(iconsSQL)).find(s=>s.code===system);
       await asRole('astir_utilities_writer');
       await assert.rejects(manage('SYSTEM',{name:'X',icon:'bad'},null),{code:'22023'});
       const electric=await manage('SYSTEM',{name:'Electrical',icon:'power'},null);
       await manage('SYSTEM',{name:'Air',icon:'air',revision:original.revision});
       await assert.rejects(manage('SYSTEM',{name:'Stale',icon:null,revision:original.revision}),{code:'P5201'});
       const zoneV=await itemVersion(zone);
       await manage('EDIT',{...zoneV,...area,bounds:'Edited limits'});
       await assert.rejects(manage('ARCHIVE',zoneV),{code:'P5201'});
       const child=await apply('EQUIPMENT',{...equipment,name:'Compressor',location:litho,area:zone});
       const childV=await itemVersion(child);
       await assert.rejects(manage('ARCHIVE',childV,otherSystem),{code:'P5201'});
       await manage('EDIT',{...childV,...equipment,location:litho,area:zone,model:'243',serial:'demo-243'});
       await assert.rejects(manage('ARCHIVE',await itemVersion(zone)),{code:'P5401'});
       await manage('ARCHIVE',await itemVersion(child));
       await manage('ARCHIVE',await itemVersion(zone));
       await assert.rejects(manage('RESTORE',await itemVersion(child)),{code:'P5402'});
       await links([air,litho],[air]);
       await assert.rejects(manage('RESTORE',await itemVersion(zone)),{code:'P5301'});
       await links([air],[air,litho]);
       await manage('RESTORE',await itemVersion(zone));
       await manage('RESTORE',await itemVersion(child));
       await asRole('astir_utilities_reader');
       assert.equal((await rows(iconsSQL)).find(s=>s.code===electric).icon,'power');
       const restored=(await db.query(inventorySQL,[system])).rows.find(a=>a.code===child);
       assert.equal(restored.model,'243');
       assert.equal(restored.area_code,zone);
       assert.equal(restored.archived_at,null);
       assert.equal((await rows(mappingSQL))[0].systems[system].history[0].action,'RESTORE');
       await exec(admin);
       await exec(inventory('059_inventory.down.sql'));
       await flags(verify,18);
       await asRole('astir_utilities_reader');
       assert.ok((await db.query(systemAssetsSQL,[system])).rows.some(a=>a.code===child));
       await exec(admin);
       console.log('PASS icons, record edits, stale guards, linked areas, archive, restore, history and downgrade');
       await assert.rejects(exec(down),/Mapping history exists/);
       await flags(verify,18);
       assert.equal(await scalar('SELECT count(*)::int FROM public.assets WHERE id=42'),1);
       console.log('PASS mapping, guarded install and removal, many-to-many, FK, audit, access and stale edits');
       const {profileSQL,saveProfileSQL}=await import('../profiles.js');
       const setup61=inventory('061_profiles.up.sql'),check61=inventory('062_profiles.verify.sql'),undo61=inventory('061_profiles.down.sql');
       await exec(setup54);
       await exec(setup61);
       await flags(check61,22);
       await exec(undo61);
       await flags(check54,20);
       await exec(setup61);
       const get=async asset=>(await db.query(profileSQL,[system,asset])).rows[0];
       const saveProfile=async (asset,body)=>(await db.query(saveProfileSQL,[system,asset,body,'technician:42'])).rows[0];
       await asRole('astir_utilities_reader');
       const {revision,version}=await get(child);
       const payload={revision,version,installed:'2026-10-15',state:'ACTIVE',specs:'Test',photo:'/9j/2Q=='};
       await assert.rejects(saveProfile(child,payload),{code:'42501'});
       const areaProfile=await get(zone);
       await asRole('astir_utilities_writer');
       await assert.rejects(saveProfile(zone,{...payload,revision:areaProfile.revision}),{code:'22023'});
       await saveProfile(zone,{revision:areaProfile.revision,version:0,specs:'Network'});
       assert.equal((await saveProfile(child,payload)).version,1);
       await assert.rejects(saveProfile(child,payload),{code:'P5201'});
       delete payload.photo;
       await saveProfile(child,{...payload,version:1,state:'IDLE'});
       await asRole('astir_utilities_reader');
       assert.equal((await get(child)).photo,'/9j/2Q==');
       assert.equal((await get(child)).state,'IDLE');
       assert.equal((await get(child)).installed,'2026-10-15');
       await asRole('astir_infra_inspector');
       assert.equal(await scalar("SELECT count(*)::int FROM infrastructure.audit_events WHERE changes->'after' ? 'profile' AND actor_ref='technician:42'"),3);
       await exec(admin);
       await assert.rejects(exec(undo61),/Profiles exist/);
       await flags(check61,22);
       console.log('PASS profiles, date, photo retention, audit, writer isolation, stale protection and guarded rollback');
       return;
     }
     const {saveSystemSQL}=await import('../utilities.js');
     const save=(code=null,name='Water',description=null,previous=null)=>db.query(saveSystemSQL,
       [code,name,description,previous,null,'technician:42']);
     for(const role of ['astir_infra_inspector','astir_utilities_reader','astir_utilities_writer']){
       await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION '+role);
       if(role!=='astir_utilities_writer') await assert.rejects(save(),{code:'42501'});
     }
     for(const q of ['SELECT * FROM public.assets','SELECT * FROM infrastructure.systems',
       'DELETE FROM infrastructure.systems WHERE false','INSERT INTO infrastructure.systems DEFAULT VALUES'])
       await assert.rejects(exec(q),{code:'42501'});
     const created=(await save()).rows[0].code;
     assert.match(created,/^U-SYS-/);
     await assert.rejects(save(null,' WATER '),{code:'23505'});
     await assert.rejects(save(null,'  '),{code:'22023'});
     await assert.rejects(save('F-SYS-001','Other',null,'Water'),{code:'P5201'});
     assert.equal((await save(created,'Water Treatment','Test','Water')).rows[0].code,created);
     await assert.rejects(save(created,'Stale',null,'Water'),{code:'P5201'});
     await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user');
     await exec(inventory('055_system_writer.down.sql'));
     await flags(inspectCheck,15);
     await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_infra_inspector');
     assert.equal(await scalar("SELECT count(*)::int FROM infrastructure.audit_events WHERE actor_ref='technician:42' AND entity_type='systems'"),2);
     assert.equal(await scalar("SELECT count(*)::int FROM infrastructure.systems WHERE name='Water Treatment'"),1);
     await exec('RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user');
     console.log('PASS system writer isolation, audit, duplicate, stale edit and rollback');
     await exec(undoInspector);
     await flags(validate,14);
     console.log('PASS inspector isolation, grants, login, escalation refusal and removal');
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
run().then(()=>run(true)).then(()=>run('reader')).then(()=>run('mapping')).catch(e=>{console.error(e.message,e.code,e.hint,e.where?.slice(-500),e.position);process.exitCode=1;});
