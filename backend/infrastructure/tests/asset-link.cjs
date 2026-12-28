// Only called with pgadmin.cjs's disposable, in-memory database.
const assert=require("node:assert/strict");
module.exports=async({exec,rows,flags,scalar,inventory,admin,asRole,apply,equipment,system,check})=>{
 await asRole("astir_utilities_writer");
 const location=await apply("LOCATION",{name:"Αεροστάσιο"});
 await exec("RESET SESSION AUTHORIZATION");
 const key="f3565ed6-d2dd-459d-8a5d-bd2caa1720c3";
 await exec(`
 ALTER TABLE public.assets ADD model text,ADD serial_number text,ADD line_id int,ADD active boolean;
 ALTER TABLE public.lines ADD name text;
 ALTER TABLE public.maintenance_tasks ADD asset_id int,ADD status text,ADD deleted_at timestamptz,
  ADD due_date timestamptz,ADD duration_min int,ADD frequency_hours int,ADD breakdown_id int,ADD scheduled_maintenance_id int;
 ALTER TABLE public.task_executions ADD asset_id int,ADD task_id int;
 ALTER TABLE public.breakdowns ADD asset_id int,ADD status text;
 ALTER TABLE public.scheduled_maintenance ADD asset_id int,ADD status text;
 ALTER TABLE public.preventive_packages ADD interval_months int;
 ALTER TABLE public.preventive_package_assignments ADD asset_id int,ADD package_id int;
 ALTER TABLE public.preventive_package_visits ADD assignment_id int,ADD closed_at timestamptz,ADD cycle_due_date date,ADD definition_snapshot jsonb;
 ALTER TABLE public.preventive_package_visit_tasks ADD visit_id int,ADD task_id int;
 INSERT INTO public.lines VALUES(1,'AIR STATION');
 INSERT INTO public.assets VALUES(3,'DSDX 243','1697',1,true);
 INSERT INTO public.maintenance_tasks(id,asset_id,status,due_date,duration_min,frequency_hours) VALUES
 (1371,3,'Planned','2026-12-15',10,480),(1376,3,'Planned','2026-12-15',5,720),
 (2498,3,'Planned','2027-01-21',20,1440),(2356,3,'Planned','2027-05-31',15,1440);
 INSERT INTO public.maintenance_tasks(id,asset_id,status,due_date,duration_min)
 SELECT i,3,'Planned','2027-11-13',(ARRAY[60,30,45,5,10])[i-2421] FROM generate_series(2422,2426) i;
 INSERT INTO public.maintenance_tasks(id,asset_id,status) SELECT i,3,'Done' FROM generate_series(1,16) i;
 INSERT INTO public.task_executions SELECT i,3,1371 FROM generate_series(1,18) i;
 INSERT INTO public.breakdowns SELECT i,3,'CLOSED' FROM generate_series(1,3) i;
 INSERT INTO public.preventive_packages VALUES(16,12);
 INSERT INTO public.preventive_package_assignments VALUES(13,3,16);
 INSERT INTO public.preventive_package_visits VALUES(10,13,now(),'2026-11-13',NULL),(11,13,NULL,'2027-11-13',NULL);
 INSERT INTO public.preventive_package_visit_tasks SELECT i,11,i FROM generate_series(2422,2426) i;
 INSERT INTO infrastructure.system_locations(system_id,location_id)
 SELECT s.id,l.id FROM infrastructure.systems s,infrastructure.locations l WHERE s.code='${system}' AND l.code='${location}';`);
 await asRole('astir_utilities_writer');
 const code=await apply("EQUIPMENT",{...equipment,location,maker:"KAESER",model:"DSDX 243",serial:"1697"});
 await exec("RESET SESSION AUTHORIZATION");
 const uid=await scalar("SELECT id FROM infrastructure.assets WHERE code='"+code+"'");
 const sql=file=>inventory(file).replaceAll(key,uid).replaceAll("U-M-001",code).replaceAll("U-SYS-001",system);
 const install=sql("076_dsdx243.up.sql"),undo=sql("076_dsdx243.down.sql");
 await exec(admin);
 await flags(sql("075_dsdx243_production.sql"),6);
 await assert.rejects(exec(install),/Utilities changed/);
 await exec("RESET SESSION AUTHORIZATION");
 await exec(`INSERT INTO infrastructure.breakdowns(id,asset_id,target_label,title,description,state,started_at,episode_start,deleted)
 VALUES(gen_random_uuid(),'${uid}','Test','Test','','OPEN',now(),now(),'{}')`);
 await asRole("astir_infra_inspector");
 await flags(sql("075_dsdx243_inspector.sql"),3);
 await exec(admin);
 await exec("UPDATE public.maintenance_tasks SET frequency_hours=720 WHERE id=1371");
 await assert.rejects(exec(install),/Production changed/);
 await exec("UPDATE public.maintenance_tasks SET frequency_hours=480 WHERE id=1371");
 await exec(install);
 await flags(sql("077_asset_links.verify.sql"),40);
 await assert.rejects(exec(install),/Precondition failed/);
 await exec("RESET SESSION AUTHORIZATION");
 await exec(`ALTER TABLE public.assets ADD idle_since timestamptz;
   CREATE TABLE public.attachments(entity_id bigint,entity_type text);
   GRANT SELECT ON public.attachments TO astircmms_user;
   INSERT INTO public.attachments VALUES(2422,'TASK'),(11,'PREVENTIVE_VISIT');
   INSERT INTO public.assets VALUES(4,'Idle',NULL,1,false,now()),(5,'Other','1697',NULL,true,NULL);`);
 await exec(admin);
 await exec("BEGIN READ ONLY");
 const station=await rows(inventory("../checks/air_station_production_readonly.sql"));
 assert.equal(station.length,2);
 const compressor=station.find(a=>a.id===3);
 assert.deepEqual(['serial_matches','pending','pm_recurring','pp_open','executions','task_files','visit_files']
   .map(k=>Number(compressor[k])),[2,9,4,1,18,1,1]);
 await exec("ROLLBACK");
 await exec("DELETE FROM public.assets WHERE id IN (4,5)");
 await asRole("astir_infra_inspector");
 await exec("BEGIN READ ONLY");
 const utilities=await rows(inventory("../checks/air_station_utilities_readonly.sql"));
 const linked=utilities.find(a=>Number(a.production_id)===3);
 assert.equal(linked.stage,"STAGED");
 assert.equal(Number(linked.bd_deleted),1);
 await exec("ROLLBACK");
 await flags(sql("078_dsdx243.verify.sql"),4);
 await asRole("astir_utilities_writer");
 const second=await apply("EQUIPMENT",{...equipment,location,maker:"KAESER",model:"CSD 125(T) SFC SN",serial:"2029",name:"CSD 125"});
 await asRole("astir_infra_inspector");
 const secondId=await scalar("SELECT id FROM infrastructure.assets WHERE code='"+second+"'");
 const batch=file=>sql(file).replaceAll("933701f4-3184-469c-9b3a-93e3b349d6f6",secondId).replaceAll("U-M-002",second);
 await exec(admin);
 await exec(`INSERT INTO public.assets(id,model,serial_number,line_id,active) VALUES
   (1,'CSD 125(T) SFC','2029',1,true),(2,'CSDX 137','3015',1,true),
   (27,'KAESER TH-371-FE (ΞΗΡΑΝΤΗΣ )','1019/9.5363.40010',1,true),
   (28,'ΑΕΡΟΦΥΛΑΚΙΑ','0000',1,true),(33,'ATLAS SCOPCO FX21','ITJ669439',1,true)`);
 await flags(batch("079_air_production.sql"),5);
 await asRole("astir_infra_inspector");
 await flags(batch("079_air_inspector.sql"),5);
 await exec(admin);
 await exec(batch("080_air.up.sql"));
 await assert.rejects(exec(batch("080_air.up.sql")),/already linked/);
 await asRole("astir_infra_inspector");
 await flags(batch("081_air.verify.sql"),5);
 assert.equal(await scalar("SELECT count(*)::int FROM infrastructure.production_asset_links WHERE production_id=28"),0);
 await exec(admin);
 await exec(sql("082_equipment_history.up.sql"));
 await flags(sql("083_equipment_history.verify.sql"),41);
 const {linkSQL,productionHistorySQL,utilityHistorySQL,reliability}=await import("../equipmentHistory.js");
 await exec("RESET SESSION AUTHORIZATION");
 await exec(`ALTER TABLE public.task_executions ADD executed_at timestamptz, ADD duration_minutes int, ADD executed_by text;
 ALTER TABLE public.maintenance_tasks ADD task text,ADD section text,ADD unit text;
 ALTER TABLE public.breakdowns ADD title text, ADD started_at timestamptz,ADD closed_at timestamptz,ADD verified_down_seconds int;
 ALTER TABLE public.preventive_packages ADD title text;
 CREATE TABLE public.breakdown_state_history(breakdown_id int,state text,started_at timestamptz,ended_at timestamptz);
 GRANT SELECT ON public.breakdown_state_history TO astircmms_user;
 INSERT INTO public.attachments VALUES(10,'PREVENTIVE_VISIT');`);
 const query=(q,...args)=>rows(q.replace(/\$(\d+)/g,(_,n)=>"'"+args[n-1]+"'"));
 await asRole("astir_utilities_reader");
 const [link]=await query(linkSQL,system,code);
 assert.equal(Number(link.production_id),3);
 const [local]=await query(utilityHistorySQL,system,code,link.revision,3);
 assert.equal(local.faults,null);
 assert.equal((await query(utilityHistorySQL,system,code,"0",3)).length,0);
 await exec(admin);
 const [prod]=await query(productionHistorySQL,3,link.serial_number,link.production_model);
 assert.deepEqual([prod.work.length,prod.faults.length,prod.visits.length,prod.visits[0].files],[18,3,1,1]);
 assert.equal((await query(productionHistorySQL,3,"wrong",link.production_model)).length,0);
 assert.deepEqual(reliability([0,2].map(h=>({at:new Date(h*3600000),closed_at:new Date((h+1)*3600000),status:"CLOSED",seconds:120})),14400000),{mtbf:120,mttr:60,down:4});
 await exec(sql("082_equipment_history.down.sql"));
 await flags(sql("077_asset_links.verify.sql"),40);
 console.log("PASS linked history, identity guards, KPI and rollback");
 await exec(batch("080_air.down.sql"));
 await asRole("astir_infra_inspector");
 assert.equal(await scalar("SELECT count(*)::int FROM infrastructure.production_asset_links"),1);
 console.log("PASS AIR STATION inventory, five links, ID 28 excluded, duplicate guard and undo");
 await asRole("astir_utilities_writer");
 await assert.rejects(rows("SELECT * FROM infrastructure.production_asset_links"),{code:"42501"});
 await exec(admin);
 await exec(undo);await flags(check,39);
 await flags(sql("075_dsdx243_production.sql"),6);
 await asRole("astir_infra_inspector");
 await flags(sql("075_dsdx243_inspector.sql"),3);
 assert.equal(await scalar("SELECT count(*)::int FROM infrastructure.audit_events WHERE entity_type='production_asset_links' AND entity_id='"+uid+"'"),2);
 console.log("PASS staged identity, source and target drift, duplicate refusal, rollback and audit");
};
