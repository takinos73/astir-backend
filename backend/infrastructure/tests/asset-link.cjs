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
 ALTER TABLE public.scheduled_maintenance ADD asset_id int;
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
 await asRole("astir_infra_inspector");
 await flags(sql("078_dsdx243.verify.sql"),4);
 await asRole("astir_utilities_writer");
 await assert.rejects(rows("SELECT * FROM infrastructure.production_asset_links"),{code:"42501"});
 await exec(admin);
 await exec(undo);await flags(check,39);
 await flags(sql("075_dsdx243_production.sql"),6);
 await asRole("astir_infra_inspector");
 await flags(sql("075_dsdx243_inspector.sql"),3);
 assert.equal(await scalar("SELECT count(*)::int FROM infrastructure.audit_events WHERE entity_type='production_asset_links'"),2);
 console.log("PASS staged identity, source and target drift, duplicate refusal, rollback and audit");
};
