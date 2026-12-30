// Executed inside the disposable pgadmin.cjs transaction.
const assert=require("node:assert/strict");
module.exports=async({db,exec,rows,scalar,admin,asRole,inventory,system,links})=>{
 const jobs=require('../pgadmin/air-schedule.json');
 const file=name=>inventory(name).replaceAll("U-SYS-001",system).replace(/U-M-00([1-5])/g,
   (_,i)=>links.find(l=>Number(l.pid)===[3,1,2,27,33][i-1]).code);
 const quote=v=>"'"+JSON.stringify(v).replaceAll("'","''")+"'";
 await exec(file("091_assign.up.sql"));
 const checks=await rows(file("092_assign.verify.sql"));
 assert.equal(checks.length,43);assert.deepEqual(checks.filter(c=>c.flag!=="OK"),[]);
 await exec("RESET SESSION AUTHORIZATION");
 for(const j of jobs.filter(t=>t.step===1)){
   const steps=jobs.filter(t=>t.package===j.package).map(t=>({task:t.task,section:null,unit:null,impact:t.id===2405?'quality':'normal',duration_min:t.minutes}));
   const snapshot=quote({tasks:steps,interval_months:+j.months});
   if(j.package===17)Object.assign(steps[0],{task:"Αντικατάσταση φίλτρου διαχωριστή",section:"Διαχωριστής",unit:"Φίλτρο διαχωριστή"});
   await exec(`INSERT INTO public.preventive_packages(id,title,interval_months,tasks) VALUES(${j.package},'PP ${j.package}',${j.months},${quote(steps)});
    INSERT INTO public.preventive_package_assignments VALUES(${j.assignment},${j.pid},${j.package},'${j.due.slice(0,10)}');
    INSERT INTO public.preventive_package_visits VALUES(${j.visit},${j.assignment},NULL,'${j.due.slice(0,10)}',${snapshot});`);
 }
 await exec(`INSERT INTO public.maintenance_tasks(id,asset_id,status,task,duration_min,frequency_hours,impact,due_date,planned_start_at)
  SELECT id,pid,'Planned',task,minutes,hours,CASE WHEN id IN (2405,1860) THEN 'quality' ELSE 'normal' END,
   due AT TIME ZONE 'Europe/Athens',start AT TIME ZONE 'Europe/Athens'
   FROM jsonb_to_recordset(${quote(jobs)}) x(id int,pid int,task text,minutes int,hours int,due timestamp,start timestamp);
  INSERT INTO public.preventive_package_visit_tasks SELECT id+10000,visit,id,step
   FROM jsonb_to_recordset(${quote(jobs)}) x(id int,visit int,step int) WHERE visit IS NOT NULL`);
 await exec(admin);
 const up=file("093_air.up.sql"),down=file("093_air.down.sql");
 await exec("SAVEPOINT before_air");
 await exec("UPDATE public.maintenance_tasks SET duration_min=42 WHERE id=2463");
 await assert.rejects(exec(up),/approved tasks/);
 await exec("ROLLBACK TO before_air");
 await exec(up);
 assert.equal(await scalar("SELECT count(*)::int FROM public.maintenance_tasks WHERE deleted_at IS NOT NULL AND asset_id<>3"),33);
 await exec("SAVEPOINT after_air");
 for(const name of ["production","infrastructure"]){
   if(name==="infrastructure")await asRole("astir_infra_inspector");
   const results=await rows(file("094_air_"+name+".sql"));
   assert.equal(results.length,5);assert.deepEqual(results.filter(r=>r.flag!=="OK"),[]);
 }
 await exec(admin);
 await assert.rejects(exec(up),/previous batch/);
 await exec("ROLLBACK TO after_air");
 await exec("RESET SESSION AUTHORIZATION; CREATE TABLE public.maintenance_reports(asset_id int,status text); GRANT SELECT ON public.maintenance_reports TO astircmms_user");
 await exec("ALTER TABLE public.scheduled_maintenance ADD title text, ADD description text, ADD scheduled_start_at timestamptz, ADD scheduled_end_at timestamptz, ALTER COLUMN id SET DEFAULT 700");
 await exec(admin);
 const retire=file("095_air_retire.up.sql"),restore=file("095_air_retire.down.sql");
 await exec("SAVEPOINT before_retire");
 await exec("UPDATE public.maintenance_tasks SET deleted_at=NULL WHERE id=2463");
 await assert.rejects(exec(retire),/Production identity/);
 await exec("ROLLBACK TO before_retire");
 await exec(retire);
 const retired=await rows(file("096_air_retire.verify.sql"));
 assert.equal(retired.length,6);assert.deepEqual(retired.filter(r=>r.flag!=="OK"),[]);
 const {productionHistorySQL}=await import("../equipmentHistory.js");
 const [history]=(await db.query(productionHistorySQL,[3,"1697","DSDX 243"])).rows;
 assert.deepEqual([history.work.length,history.faults.length,history.visits.length],[18,3,1]);
 await exec("SAVEPOINT retired");
 await exec("SET LOCAL search_path=public");
 const api=require("node:fs").readFileSync(require("node:path").join(__dirname,"../../index.js"),"utf8");
 const sm=api.split('app.post("/scheduled-maintenance",')[1].match(/INSERT INTO scheduled_maintenance[^\x60]+/)[0];
 const checkSerial=api.split('const retired = await client.query(')[1].split("\x60")[1];
 for(const r of retired.filter(r=>r.pid!==28)){
   const sn=await scalar("SELECT serial_number FROM public.assets WHERE id="+r.pid);
   assert.equal((await db.query(checkSerial,[sn])).rows[0].active,false);
 }
 const schedule=id=>db.query(sm,[id,"SM",null,"2027-01-01","2027-01-02"]);
 assert.equal((await schedule(3)).rows.length,0);
 assert.equal((await schedule(28)).rows.length,1);
 await exec("ROLLBACK TO retired");
 await assert.rejects(exec(retire),/Production identity/);
 await exec("ROLLBACK TO retired");
 await exec("UPDATE public.assets SET model='Changed' WHERE id=1");
 await assert.rejects(exec(restore),/Production identity/);
 await exec("ROLLBACK TO retired");
 await exec(restore);
 assert.equal(await scalar("SELECT count(*)::int FROM public.assets WHERE active AND id IN(1,2,3,27,28,33)"),6);
 console.log("PASS 7.5 five inactive, ID 28 active, history preserved, work and replay guards, undo");
 await exec("ROLLBACK TO after_air");
 if(process.env.UT_PREVENTIVE_BROWSER==="1"){
   await testAssigned(db,asRole,system,links.find(l=>Number(l.pid)===27).code);
   await exec("ROLLBACK TO after_air");
 }
 await asRole("astir_utilities_reader");
 const {workspaceSQL}=await import("../workspace.js");
 const mine=async id=>rows(workspaceSQL(false,false,true).replaceAll('$1',String(id)));
 const code=links.find(l=>Number(l.pid)===2).code;
 const {dashboardSQL}=await import("../dashboard.js");
 const dashboard=await rows(dashboardSQL);
 const target=dashboard.find(t=>t.code===code);
 assert.equal(Number(target.production_id),2);
 assert.equal(target.jobs.filter(j=>j.kind==="PP").length,1);
 assert.equal(target.jobs.find(j=>j.kind==="PP").pending,6);
 assert.ok(dashboard.some(t=>t.jobs?.some(j=>j.quality)));
 const [plan]=await rows(`SELECT * FROM infrastructure.utility_preventive WHERE code='${code}' AND kind='PP'`);
 assert.equal(plan.steps.length,6);
 assert.equal(plan.steps[0].unit,null);
 const save=async(op,version,index,person,extra={})=>{
   await asRole('astir_utilities_writer');
   await scalar(`SELECT infrastructure.save_preventive('${system}','${code}',${quote({op,id:plan.id,revision:plan.revision,
     version,index,person,name:'Tech '+person,...extra})},'technician:${person||42}')`);
   await asRole('astir_utilities_reader');
 };
 await save("ASSIGN",1,-1,71);
 await save("ASSIGN",2,0,72);
 assert.equal((await mine(71)).length,5);
 const own=await mine(72);
 assert.equal(own.length,1);assert.equal(own[0].task_index,0);
 await exec("SAVEPOINT assigned");
 await assert.rejects(save("DONE",3,0,71,{own:true,actual:1,note:""}),/Changed assignment/);
 await exec("ROLLBACK TO assigned");
 for(let i=0;i<6;i++)await save("DONE",3+i,i,i===0?72:71,{own:true,actual:1,note:""});
 assert.equal((await mine(72)).length,0);
 await save("CLOSE",9);
 const [next]=await rows(`SELECT steps FROM infrastructure.utility_preventive WHERE id='${plan.id}'`);
 assert.equal(next.steps[0].unit,"Φίλτρο διαχωριστή");
 assert.equal(next.steps[0].assignee,72);
 assert.equal(next.steps[0].next_template,undefined);
 await exec(admin);
 await assert.rejects(exec(down),/Stop rollback/);
 await exec("ROLLBACK TO after_air");
 await exec(down);
 assert.equal(await scalar("SELECT count(*)::int FROM public.maintenance_tasks WHERE asset_id<>3 AND deleted_at IS NULL"),33);
 console.log("PASS 33-task AIR transfer, exact schedule, assignment isolation, PP17 rollover, guarded undo");
};

async function testAssigned(db,asRole,system,code){
 const {mountUtilities}=await import("../utilities.js");
 const express=require("express"),app=express();
 app.use(express.json());
 const url="postgres://astir_utilities_reader:mock@example.invalid/astircmms";
 const service=mountUtilities(app,{async query(q){
   return q.text.includes("id::int AS id")?{rows:[{id:7,name:"Local crew"}]}:{rowCount:1};
 }},{UTILITIES_DATABASE_URL:url,UTILITIES_WRITER_DATABASE_URL:url.replace("_reader","_writer"),
   UTILITIES_DASHBOARD_PREVIEW:"true",UTILITIES_EQUIPMENT_HISTORY:"true",UTILITIES_SYSTEM_PP:"true",
   ...Object.fromEntries(["ENABLED","SYSTEM_WRITES","MAPPING_ENABLED","INVENTORY_ENABLED","PROFILES_ENABLED",
     "PLANNED_ENABLED","PREVENTIVE_ENABLED","BREAKDOWNS_ENABLED","UNIFIED_TASKS","TEAM_READ","PLANNER_TASK_WRITES","TECHNICIAN_DONE"]
     .map(k=>["UTILITIES_"+k,"true"]))},async c=>({on(){},async connect(){
       await asRole(c.user);
       // The AIR fixture already runs inside an outer transaction.
       const tx={BEGIN:"SAVEPOINT pp_bulk",COMMIT:"RELEASE SAVEPOINT pp_bulk",ROLLBACK:"ROLLBACK TO pp_bulk"};
       return {query:(q,args)=>db.query(tx[q]||q,args),release(){}};
     },async query(q,params){await asRole(c.user);return db.query(q,params)}}));
 app.get("/",(_,res)=>res.send('<div id="utility-panel"></div>'));
 const server=app.listen(0,"127.0.0.1");
 let browser;
 try{
   await require("node:events").once(server,"listening");
   const base="http://127.0.0.1:"+server.address().port;
   const path="/api/utilities/systems/"+system+"/assets/"+code+"/preventive";
   const token=(id,role="technician")=>service.issue(id,role).utilitiesToken;
   const planner=token(8,"planner"),tech=token(7),other=token(9);
   const get=(route,key,data)=>fetch(base+route,{method:data?"POST":"GET",headers:{Authorization:"Bearer "+key,
     "Content-Type":"application/json"},body:JSON.stringify(data)});
   const data=await (await get(path,planner)).json();
   const route="/api/utilities/dashboard";
   assert.ok((await (await get(route,planner)).json()).targets.some(t=>t.code===code));
   assert.deepEqual((await (await get(route,tech)).json()).targets,(await (await get(route,planner)).json()).targets);
   const owner=service.issue(42,"admin");
   assert.equal(owner.dashboardPreview,true);
   assert.ok((await (await get(route,owner.utilitiesToken)).json()).targets.some(t=>t.code===code));
   assert.equal(data.canAssign,true);
   browser=await require("puppeteer-core").launch({executablePath:process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe",
     headless:true,args:["--disable-background-networking","--disable-sync","--no-first-run"]});
   const page=await browser.newPage();
   page.setDefaultTimeout(5000);
   await page.goto(base);
   await page.addScriptTag({path:require("node:path").resolve(__dirname,"../../../frontend/js/features/utilityExecution.js")});
   await page.addScriptTag({path:require("node:path").resolve(__dirname,"../../../frontend/js/features/utilityPreventive.js")});
   await page.evaluate(({path,planner,system,code,revision})=>{
     const put=(p,tag,text)=>{const n=document.createElement(tag);p.append(n);n.textContent=text;return n};
     const button=(p,text,fn,cls)=>{const b=put(p,"button",text);b.type="button";b.onclick=fn;b.className=cls||"";return b};
     const d=put(document.querySelector("#utility-panel"),"dialog","");d.showModal();
     const request=async(s,c,p)=> (await fetch(path,{method:p?"POST":"GET",body:p?JSON.stringify(p):undefined,
       headers:{Authorization:"Bearer "+planner,"Content-Type":"application/json"}})).json();
     window.utilityPreventive({d,body:put(d,"div",""),row:{name:"Air",code:system},item:{name:"Dryer",code,revision},
       request,put,button,readOnly:true,plannerTasks:true}).show();
   },{path,planner,system,code,revision:data.revision});
   await page.waitForSelector(".pm-line .pm-assign");
   assert.match(await page.$eval(".pm-line",e=>e.textContent),/QUALITY/);
   await page.click(".pm-line .pm-assign");
   await page.select(".pm-dialog select","7");
   await page.click(".pm-dialog [type=submit]");
   await page.waitForSelector(".pm-message");
   const workspace="/api/utilities/workspace?history=0";
   const teamRows=(await (await get(workspace,tech)).json()).rows.filter(r=>r.code===code);
   const mine=teamRows.filter(r=>r.execution);
   assert.ok(teamRows.length>mine.length);
   assert.equal(mine.length,1);assert.match(mine[0].instructions,/QUALITY/);
   const done={...mine[0].execution,op:"DONE",actual:50,note:"Test"};
   assert.equal((await get(path,other,done)).status,409);
   assert.equal((await get(path,tech,{...done,person:7})).status,403);
   assert.equal((await get(path,tech,done)).status,200);
   assert.equal((await get(path,tech,done)).status,409);
   console.log("PASS Chrome Planner assignment, QUALITY, technician ownership and stale replay");
   const ppId=require("node:crypto").randomUUID();
   const postPackage=async(role,action)=>(await get(path,role==="admin"?owner.utilitiesToken:tech,
     {id:ppId,revision:data.revision,...action})).status;
   assert.equal(await postPackage("admin",{op:"CREATE",kind:"PP",title:"Batch",months:2,due:"2029-01-01",
     steps:[{title:"First",minutes:5},{title:"Second",minutes:6}]}),200);
   const assign={op:"ASSIGN",index:0,version:1,person:7};
   assert.equal(await postPackage("admin",assign),200);
   const batch={op:"BULK_DONE",version:2,note:"",steps:[{index:0,actual:7},{index:1,actual:8}]};
   assert.equal(await postPackage("technician",batch),409);
   assert.equal(await postPackage("admin",{...assign,index:1,version:2}),200);
   batch.version=3;
   assert.equal(await postPackage("technician",{...batch,person:7}),403);
   assert.equal(await postPackage("technician",{...batch,steps:[batch.steps[0],batch.steps[0]]}),400);
   assert.equal(await postPackage("technician",batch),200);
   assert.equal(await postPackage("technician",batch),409);
   console.log("PASS own PP batch, mixed assignments, duplicate selection and replay");
 }finally{await browser?.close();server.close()}
}
