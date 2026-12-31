// Isolated HTTP and Postgres checks. No application connection or credentials.
const assert=require("node:assert/strict"),express=require("express");
const {PGlite}=require("@electric-sql/pglite");
(async()=>{
 const {mountUtilities}=await import("../infrastructure/utilities.js");
 const db=new PGlite();
 const sql=require("node:fs").readFileSync(__dirname+"/810_production.sql","utf8")
   .replace("current_database()<>'astircmms'","false")
   .replace("session_user<>'astir_cmms_prod'","false").replace("current_user<>'astircmms_user'","false");
 await db.exec(`
 CREATE TABLE technicians(id int PRIMARY KEY,name text,role text,active boolean DEFAULT true,is_user boolean DEFAULT true);
 INSERT INTO technicians VALUES(1,'Admin','Admin'),(2,'Plan','Planner'),(3,'T','Technician'),(4,'Other','Technician'),(5,'P2','Planner');
 CREATE TABLE assets(id int PRIMARY KEY,active boolean);
 INSERT INTO assets VALUES(1,true);
 CREATE TABLE maintenance_tasks(id int PRIMARY KEY,asset_id int,task text,section text,unit text,duration_min int,status text,deleted_at timestamptz);
 INSERT INTO maintenance_tasks SELECT i,1,'Step '||i,'s','u',10,'Planned' FROM generate_series(1,5)i;
 CREATE TABLE preventive_package_visits(id int PRIMARY KEY,assignment_id int,closed_at timestamptz);
 CREATE TABLE preventive_package_visit_tasks(visit_id int,task_id int,task_order int);
 INSERT INTO preventive_package_visits VALUES(55,8,NULL);
 INSERT INTO preventive_package_visit_tasks VALUES(55,2,1),(55,3,2);
 CREATE SCHEMA infrastructure;
 CREATE TABLE infrastructure.utility_preventive(kind text,id uuid,number bigint,system_code text,code text,revision text,version int,steps jsonb);
 CREATE TABLE infrastructure.utility_planned(id uuid,wo bigint,system_code text,code text,revision text,version int,title text,minutes int,assignee int,assigned_name text,due text,notes text,finished_at timestamptz);
 CREATE TABLE infrastructure.utility_breakdowns(id uuid,number bigint,system_code text,code text,revision text,version int,tasks jsonb,deleted jsonb);
 INSERT INTO infrastructure.utility_preventive VALUES('PP',gen_random_uuid(),28,'U-SYS-004','U-SYS-004','14',1,
 '[{"title":"t1","minutes":10},{"title":"t2","minutes":15},{"title":"closed","log":{}}]');
 CREATE FUNCTION infrastructure.save_preventive(text,text,jsonb,text) RETURNS int LANGUAGE plpgsql AS $$
 BEGIN
 UPDATE infrastructure.utility_preventive SET version=version+1 WHERE version=($3->>'version')::int AND $3->>'op'='ASSIGN' AND $4='technician:2';
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale' USING ERRCODE='P5201'; END IF;
 RETURN 28;
 END $$;`);
 for(const mode of ["CHECK","APPLY","VERIFY"])await db.exec(sql.replace(":= 'CHECK'",":= '"+mode+"'"));
 const pool={on(){},release(){},connect:async()=>pool,async query(q,v){
   const result=await (typeof q==="string"?db.query(q,v):db.query(q.text,q.values));
   return {...result,rowCount:result.rows.length};
 }};
 const env={UTILITIES_DATABASE_URL:"postgres://astir_utilities_reader:mock@example.invalid/astircmms",
   UTILITIES_WRITER_DATABASE_URL:"postgres://astir_utilities_writer:mock@example.invalid/astircmms",CMMS_TASK_ASSIGNMENTS:"true"};
 for(const k of ["ENABLED","SYSTEM_WRITES","MAPPING_ENABLED","INVENTORY_ENABLED","PROFILES_ENABLED","PLANNED_ENABLED",
   "PREVENTIVE_ENABLED","BREAKDOWNS_ENABLED","UNIFIED_TASKS","TEAM_READ","PLANNER_TASK_WRITES","SYSTEM_PP"])env["UTILITIES_"+k]="true";
 const app=express();app.use(express.json());
 const service=mountUtilities(app,pool,env,async()=>pool);
 const server=app.listen(0,"127.0.0.1");
 try{
   await require("node:events").once(server,"listening");
   const url="http://127.0.0.1:"+server.address().port+"/api/utilities/workspace/assignments";
   const tokens=["","admin","planner","technician"].map((r,i)=>i?service.issue(i,r).utilitiesToken:"bad");
   const call=(i,body)=>fetch(url,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+tokens[i],"Content-Type":"application/json","x-cmms-role":"admin"},body:JSON.stringify(body)});
   const get=async i=>{const r=await call(i);assert.equal(r.status,200);return r.json()};
   const post=async(i,items,person,source="Production")=>(await call(i,{source,items,person})).status;
   assert.equal((await call(0)).status,401);
   const tech=await get(3);
   assert.equal(tech.manage,false);assert.equal(tech.production.length,5);assert.equal(tech.people.length,0);
   const step=(s,k)=>s.production.find(x=>x.key===String(k));
   const a=step(tech,1),b=step(tech,2);
   assert.equal(await post(3,[a],3),403);
   assert.equal(await post(2,[a],5),400);
   assert.equal(await post(1,[a,a],3),400);
   const applied=await call(1,{source:"Production",items:[a,b],person:2});
   assert.equal(applied.status,200);
   const {receipt}=await applied.json();
   assert.equal(await post(2,[step(tech,3),b],3),409);
   assert.equal(step(await get(3),3).person,null);
   assert.equal(step(await get(3),2).name,"Plan");
   assert.equal(await post(1,receipt.filter(x=>x.key==="1")),200);
   assert.equal(await post(1,receipt),409);
   assert.equal(step(await get(1),1).person,null);
   await db.exec("UPDATE maintenance_tasks SET status='Done' WHERE id IN (2,3);UPDATE preventive_package_visits SET closed_at=now();INSERT INTO preventive_package_visits VALUES(56,8,NULL);INSERT INTO preventive_package_visit_tasks VALUES(56,4,1),(56,5,2);UPDATE maintenance_tasks SET task='Step 2' WHERE id=4;");
   assert.equal(step(await get(3),4).person,2);
   await db.exec("UPDATE maintenance_tasks SET task='replacement' WHERE id=4");
   assert.equal(step(await get(3),4).person,null);
   assert.equal(await post(1,[b],4),409);
   assert.equal(tech.utilities.length,2);
   assert.equal(await post(3,tech.utilities,3,"Utilities"),403);
   const util=await call(2,{source:"Utilities",items:tech.utilities,person:3});
   assert.equal(util.status,200);
   const undo=(await util.json()).receipt;
   assert.ok(undo.every(x=>x.stamp.endsWith(":3")));
   assert.equal(await post(2,tech.utilities,4,"Utilities"),409);
   assert.equal((await db.query("SELECT version FROM infrastructure.utility_preventive")).rows[0].version,3);
   console.log("PASS 8.1 SQL, role isolation, team read, assignment, stale batch, PP rollover, removal and Utilities versioning");
 }finally{server.close();await db.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

