const assert = require("node:assert/strict");
const express = require("express");
const {once} = require("node:events");
// Simulate an earlier login without sleeping or changing the clock during I/O.
function earlierLogin(service,id,role,hours=2){
 const realNow=Date.now;
 try{
   Date.now=()=>realNow()-hours*3600000;
   return service.issue(id,role);
 }finally{Date.now=realNow}
}
async function run(){
 const {mountUtilities,readerConfig,systemsSQL,systemAssetsSQL,saveSystemSQL} = await import("../utilities.js");
 const env={UTILITIES_ENABLED:"true", UTILITIES_DATABASE_URL:"postgres://astir_utilities_reader:mock@example.invalid/astircmms"};
 const app=express();
 assert.equal(mountUtilities(app,{},{}),null);
 assert.equal(readerConfig({...env,UTILITIES_DATABASE_URL:env.UTILITIES_DATABASE_URL+"?sslmode=disable"}),null);
 assert.equal(readerConfig({...env,UTILITIES_DATABASE_URL:env.UTILITIES_DATABASE_URL.replace("astir_utilities_reader","other")}),null);
 let admin=true, reads=0, failed=false;
 const api=mountUtilities(app,{async query(q){ assert.deepEqual(q.values,[42,["admin"]]);return {rowCount:admin?1:0}; }},env,
   async config=>{
    assert.equal(config.ssl.rejectUnauthorized,true);
    return {on(){},async query(sql,args){
      if(sql===systemAssetsSQL){
        assert.deepEqual(args,['U-SYS-001']);
        return {rows:[{code:"U-M-001"}]};
      }
      assert.equal(sql,systemsSQL);reads++;if(failed)throw Error("private");return {rows:[{code:"U-SYS-001"}]};
    }};
   });
 const server=app.listen(0,"127.0.0.1");
 try{
   await once(server,"listening");
   const base="http://127.0.0.1:"+server.address().port+"/api/utilities/";
   const call=(token,method="GET")=>fetch(base+(method==="DELETE"?"session":"systems"),
     {method,headers:{"x-cmms-role":"admin",Authorization:"Bearer "+token}});
   assert.equal((await call("fake")).status,401);
   assert.equal(reads,0);
   assert.equal(api.issue(42,"admin").unifiedTasks,undefined);
   assert.equal((await fetch(base+"workspace")).status,404);
   assert.equal((await call(earlierLogin(api,42,"admin").utilitiesToken)).status,401);
   const token=api.issue(42,"admin").utilitiesToken;
   const detail=(code,auth=token)=>fetch(base+'systems/'+code+'/assets',{headers:{Authorization:'Bearer '+auth}});
   assert.equal((await detail('U-SYS-001','fake')).status,401);
   assert.equal((await detail('F-SYS-001')).status,400);
   assert.deepEqual(await (await detail('U-SYS-001')).json(),{assets:[{code:'U-M-001'}]});
   assert.equal((await call(token,"POST")).status,404);
   const ok=await call(token);
   assert.equal(ok.status,200);
   assert.equal((await ok.json()).systems[0].code,"U-SYS-001");
   failed=true;
   const bad=await call(token);
   assert.equal(bad.status,503);
   assert.ok(!(await bad.text()).includes("private"));
   admin=false;
   assert.equal((await detail('U-SYS-001',api.issue(42,"admin").utilitiesToken)).status,403);
   assert.equal((await call(token)).status,403);
   assert.equal((await call(token)).status,401);
   const second=api.issue(42,"admin").utilitiesToken;
   assert.equal((await call(second,"DELETE")).status,204);
   assert.equal((await call(second)).status,401);
   assert.equal(reads,2);
   console.log("PASS API disabled by default, identity, authorization, read-only, outage, role change and logout");
 }finally{server.close();}
 const writeApp=express();
 writeApp.use(express.json());
 const writeEnv={...env,UTILITIES_SYSTEM_WRITES:"true",UTILITIES_WRITER_DATABASE_URL:env.UTILITIES_DATABASE_URL.replace("_reader","_writer")};
 const {mappingSQL,applyMappingSQL,iconsSQL,inventorySQL,manageSQL}=await import("../mapping.js");
 // A team session only permits the unified projection, never the Admin endpoints.
 const teamApp=express();
 const identities=new Map([[7,"technician"],[8,"supervisor"]]);
 const {workspaceSQL,workspaceCountSQL}=await import("../workspace.js");
 const team=mountUtilities(teamApp,{async query(q){
   const [id,roles]=q.values;
   return {rowCount:roles.includes(identities.get(id))?1:0};
 }},{...writeEnv,UTILITIES_MAPPING_ENABLED:"true",UTILITIES_INVENTORY_ENABLED:"true",UTILITIES_PROFILES_ENABLED:"true",
   UTILITIES_PLANNED_ENABLED:"true",UTILITIES_PREVENTIVE_ENABLED:"true",UTILITIES_BREAKDOWNS_ENABLED:"true",
   UTILITIES_UNIFIED_TASKS:"true",UTILITIES_TEAM_READ:"true",UTILITIES_UNIFIED_DEFAULT_ROLES:" Admin, planner,manager "},async config=>({
   on(){},async query(sql,args){
     assert.equal(config.user,"astir_utilities_reader");
     if(sql===workspaceCountSQL){assert.deepEqual(args,[]);return {rows:[{completed:2}]}}
     if(sql===systemsSQL)return {rows:[{code:"U-SYS-001"}]};
     if(sql===systemAssetsSQL){assert.deepEqual(args,["U-SYS-001"]);return {rows:[{code:"U-M-001"}]}}
     if(sql===workspaceSQL(false,false,false,false,true))assert.deepEqual(args,[7]);
     else {assert.equal(sql,workspaceSQL(true));assert.deepEqual(args,[])}
     return {rows:[{title:"Check",id:"private",task_index:3,revision:"private"}]};
   }
 }));
 const ts=teamApp.listen(0,"127.0.0.1");
 try{
   await once(ts,"listening");
   const prefix="http://127.0.0.1:"+ts.address().port+"/api/utilities/";
   for(const role of ["manager","shift_foreman","other",undefined])assert.equal(team.issue(9,role),null);
   for(const [id,role] of [[7,"technician"],[8,"planner"]]){
     const session=team.issue(id,role);
     assert.equal(session.unifiedDefault,role==="planner");
     assert.equal(session.utilitiesReadOnly,true);
     const call=(path,method="GET")=>fetch(prefix+path,{method,headers:{Authorization:"Bearer "+session.utilitiesToken}});
     const query="workspace?history="+Number(id===8);
     assert.deepEqual(await (await call(query)).json(),{rows:[{title:"Check"}],completed:id===7?2:1});
     for(const path of ["systems","systems/U-SYS-001/assets","systems/U-SYS-001/assets/U-M-001/profile",
       ...["planned","preventive","breakdowns"].map(kind=>"systems/U-SYS-001/assets/U-M-001/"+kind)]){
       const response=await call(path);
       if(role==="planner"&&(path==="systems"||path.endsWith("/assets"))){
         assert.deepEqual(await response.json(),path==="systems"?
           {systems:[{code:"U-SYS-001"}],canManageSystems:false}:{assets:[{code:"U-M-001"}]});
       }else assert.equal(response.status,403);
       assert.equal((await call(path.replace(/assets$/,"mapping"),path.endsWith("profile")?"PATCH":"POST")).status,403);
     }
     assert.equal((await call("systems/U-SYS-001/assets?inventory=1")).status,403);
     identities.delete(id);
     assert.equal((await call(query)).status,403);
     assert.equal((await call(query)).status,401);
   }
   console.log("PASS Planner active inventory only, Technician workspace only, team totals, supervisor alias, revoked roles");
 }finally{ts.close()}
 const mappingApp=express();
 mappingApp.use(express.json());
 let saves=0;
 const {profileSQL,saveProfileSQL}=await import("../profiles.js");
 const {plannedSQL,savePlannedSQL}=await import("../planned.js");
 const {breakdownSQL,saveBreakdownSQL}=await import("../breakdowns.js");
 const {preventiveSQL,savePreventiveSQL,gasLinkSQL,linkedPreventiveSQL,gasVisitsSQL}=await import("../preventive.js");
 const {areasSQL,uploadVisit}=await import("../systemPP.js");
 let gasReads=0;
 const mapping=mountUtilities(mappingApp,{async query(q){
   if(q.text===gasVisitsSQL){
     gasReads++;
     return {rows:[22,24].map(visit=>({visit,steps:Array(6).fill({})}))};
   }
   if(q.text.includes("id::int AS id"))return {rows:q.values[0]===99?[]:[{id:7,name:"Tech"}]};
   return {rowCount:admin?1:0};
 }},{...writeEnv,UTILITIES_MAPPING_ENABLED:"true",UTILITIES_INVENTORY_ENABLED:"true",UTILITIES_PROFILES_ENABLED:"true",UTILITIES_PLANNED_ENABLED:"true",UTILITIES_PREVENTIVE_ENABLED:"true",UTILITIES_BREAKDOWNS_ENABLED:"true",UTILITIES_UNIFIED_TASKS:"true",UTILITIES_TEAM_READ:"true",UTILITIES_PLANNER_TASK_WRITES:"true",UTILITIES_SYSTEM_PP:"true"},
   async config=>({on(){},async query(sql,args){
     if(sql===breakdownSQL){
       assert.equal(config.user,"astir_utilities_reader");
       assert.deepEqual(args,["U-SYS-001","U-M-001","active",10]);
       return {rows:[{revision:"14",rows:[]}]};
     }
     if(sql===saveBreakdownSQL){
       assert.equal(config.user,"astir_utilities_writer");
       assert.equal(args[3],"technician:42");
       assert.equal(args[2].name,args[2].op==="DONE"?null:"Tech");
       return {rows:[{number:42}]};
     }
     if(sql.includes("prosrc LIKE '%executedAt%'"))return {rows:[{}]};
     if(sql===areasSQL)return {rows:[{code:"U-Z-001"}]};
     if(sql===gasLinkSQL)return {rows:[{}]};
     if(sql===linkedPreventiveSQL){
       assert.equal(args[0],"U-SYS-004");
       assert.equal(JSON.parse(args[4])[0].source,"Production");
       return {rows:[{revision:"14",history:2,rows:[]}]};
     }
     if(sql===preventiveSQL){
       if(args[1]===args[0])return {rows:[{revision:"14",rows:[]}]};
       assert.equal(config.user,"astir_utilities_reader");
       assert.deepEqual(args,["U-SYS-001","U-Z-001","PP",10]);
       return {rows:[{revision:"14",rows:[]}]};
     }
     if(sql===savePreventiveSQL){
       assert.equal(config.user,"astir_utilities_writer");
       assert.equal(args[3],"technician:42");
       if(args[2].op==="DONE")assert.equal(args[2].name,"Tech");
       if(args[2].op==="REOPEN")assert.equal(args[2].actorRole,args[2].kind==="PP"?"admin":"planner");
       if(args[2].op==="CLOSE")throw {code:"P6302"};
       return {rows:[{number:42}]};
     }
     if(sql===plannedSQL){
       assert.equal(config.user,"astir_utilities_reader");
       assert.deepEqual(args,["U-SYS-001","U-M-001",true,20]);
       return {rows:[{revision:"14",jobs:[]}]};
     }
     if(sql===savePlannedSQL){
       assert.equal(config.user,"astir_utilities_writer");
       assert.equal(args[3],"technician:42");
       assert.equal(args[2].name,args[2].op==="UNDO"?null:"Tech");
       if(args[2].version===2)throw {code:"P5201"};
       return {rows:[{wo:15}]};
     }
     if(sql===systemsSQL)return {rows:[{code:"U-SYS-001"}]};
     if(sql===iconsSQL)return {rows:[{code:"U-SYS-001",name:"Air",description:null,icon:"air",revision:"15"}]};
     if(sql===inventorySQL)return {rows:[{code:"U-Z-001",revision:"14"}]};
     if(sql===profileSQL){
       assert.equal(config.user,"astir_utilities_reader");
       return {rows:[{revision:"14",version:0}]};
     }
     if(sql===saveProfileSQL){
       assert.equal(config.user,"astir_utilities_writer");
       assert.equal(args[3],"technician:42");
       return {rows:[{version:1}]};
     }
     if(sql===mappingSQL){
       assert.equal(config.user,"astir_utilities_reader");
       return {rows:[{locations:[{code:"LOC-001"},{code:"LOC-002"}],systems:{"U-SYS-001":{links:{"LOC-001":{equipment:1,areas:0}}}}}]};
     }
     assert.equal(config.user,"astir_utilities_writer");
     assert.equal(sql,["EDIT","ARCHIVE","RESTORE","SYSTEM"].includes(args[1])?manageSQL:applyMappingSQL);
     assert.equal(args[3],"technician:42");
     saves++;
     return {rows:[{code:"U-Z-001"}]};
   }}));
 const ms=mappingApp.listen(0,"127.0.0.1");
 try{
   await once(ms,"listening");
   const base="http://127.0.0.1:"+ms.address().port+"/api/utilities/systems";
   assert.equal(api.issue(7,"technician"),null);
   assert.equal(api.issue(8,"planner"),null);
   const session=mapping.issue(42,"admin");
   assert.equal(session.unifiedTasks,true);
   assert.equal(session.unifiedDefault,false);
   const headers={"Content-Type":"application/json",Authorization:"Bearer "+session.utilitiesToken};
   const send=body=>fetch(base+"/U-SYS-001/mapping",{method:"POST",headers,body:JSON.stringify(body)});
   const area={op:"AREA",name:"Air",location:"LOC-001",bounds:"Network"};
   admin=true;
   const workspace=base.replace("/systems","/workspace");
   assert.equal((await fetch(workspace)).status,401);
   const {historyBounds}=await import("../workspace.js");
   const since="2026-03-28T22:00:00.000Z",until="2026-03-29T21:00:00.000Z";
   assert.deepEqual(historyBounds({since,until}),[since,until]);
   assert.equal(historyBounds({since:until,until:since}),null);
   assert.equal(historyBounds({since:"bad",until}),null);
   assert.equal((await fetch(workspace+"?history=1&since="+since,{headers})).status,400);
   assert.equal((await fetch(workspace+"?history=2",{headers})).status,400);
   assert.equal((await fetch(workspace,{headers,method:"POST"})).status,404);
   assert.equal((await (await fetch(base,{headers})).json()).systems[0].location_count,1);
   assert.equal((await send({...area,actor:"fake"})).status,400);
   assert.equal((await send({...area,location:"LOC-002"})).status,409);
   assert.equal((await send({op:"LINKS",locations:[],previous:["LOC-001"]})).status,409);
   assert.equal((await send({op:"LINKS",locations:["LOC-002"],previous:[]})).status,409);
   assert.equal((await send(area)).status,200);
   assert.equal((await send({op:"LOCATION",name:"Crown"})).status,200);
   assert.equal((await send({op:"LINKS",locations:["LOC-001","LOC-002"],previous:["LOC-001"]})).status,200);
   assert.equal(saves,3);
   assert.equal((await (await fetch(base,{headers})).json()).registry.inventory,true);
   assert.equal((await (await fetch(base+"/U-SYS-001/assets?inventory=1",{headers})).json()).assets[0].revision,"14");
   const archive={op:"ARCHIVE",code:"U-Z-001",revision:"14"};
   assert.equal((await send({...archive,actor:"fake"})).status,400);
   assert.equal((await send({...archive,revision:null})).status,400);
   assert.equal((await send({...area,...archive,op:"EDIT"})).status,200);
   assert.equal((await send(archive)).status,200);
   assert.equal((await send({...archive,op:"RESTORE"})).status,200);
   const style=icon=>fetch(base+"/U-SYS-001",{method:"PATCH",headers,body:JSON.stringify({
     name:"Air",description:"",previous:{name:"Air",description:null},icon,revision:"15"})});
   assert.equal((await style("<svg>")).status,400);
   assert.equal((await style("power")).status,200);
   const url=base+"/U-SYS-001/assets/U-M-001/profile";
   const update=data=>fetch(url,{method:"PATCH",headers,body:JSON.stringify(data)});
   const profile={revision:"14",version:0,state:"ACTIVE",installed:"2026-02-01",specs:"example"};
   assert.equal((await fetch(url)).status,401);
   assert.equal((await (await fetch(url,{headers})).json()).version,0);
   for(const bad of [{installed:"2026-02-30"},{state:"bad"},{actor:"fake"},{photo:"invalid"},{version:-1}])
     assert.equal((await update({...profile,...bad})).status,400);
   assert.equal((await (await update(profile)).json()).version,1);
   console.log("PASS profile authorization, reader/writer, actor, date and image validation");
   const orders=base+"/U-SYS-001/assets/U-M-001/planned";
   const postJob=p=>fetch(orders,{method:"POST",headers,body:JSON.stringify(p)});
   const job={id:require("node:crypto").randomUUID(),revision:"14",op:"CREATE",title:"Test",notes:"",minutes:30,due:"2026-12-24",person:7};
   assert.equal((await fetch(orders)).status,401);
   assert.equal((await fetch(orders+"?page=-1",{headers})).status,400);
   assert.equal((await (await fetch(orders+"?history=1&page=1",{headers})).json()).people[0].name,"Tech");
   for(const bad of [{due:"2026-02-29"},{actor:"other"},{name:"forged"},{person:99},{minutes:0},{op:"UNDO"},{title:" "}])
     assert.equal((await postJob({...job,...bad})).status,400);
   assert.equal((await postJob(job)).status,200);
   assert.equal((await postJob({...job,op:"EDIT",version:2})).status,409);
   const done={id:job.id,revision:"14",op:"DONE",version:1,person:7,actual:43,comment:""};
   assert.equal((await postJob(done)).status,200);
   assert.equal((await postJob({...done,person:null})).status,400);
   console.log("PASS planned task API, paging, active roster, actor, validation and stale version");
   const bdUrl=base+"/U-SYS-001/assets/U-M-001/breakdowns";
   const postBD=p=>fetch(bdUrl,{method:"POST",headers,body:JSON.stringify(p)});
   const assignment={op:"ASSIGN",revision:"14",version:2,id:job.id,title:"Repair",person:7};
   assert.equal((await fetch(bdUrl)).status,401);
   assert.equal((await fetch(bdUrl+"?page=1",{headers})).status,200);
   assert.equal((await fetch(bdUrl+"?history=true",{headers})).status,400);
   assert.equal((await postBD(assignment)).status,200);
   const historical={...assignment,op:"HISTORY_TASK",episode:0,note:"Repair completed",
     workStart:"2026-03-01T10:00:00.000Z",workEnd:"2026-03-01T10:45:00.000Z"};
   assert.equal((await postBD(historical)).status,200);
   for(const invalid of [{episode:-1},{person:99},{workStart:historical.workEnd},
     {workEnd:"2026-03-01T10:45:05.000Z"},{minutes:90},{name:"forged"},{note:""}]){
     assert.equal((await postBD({...historical,...invalid})).status,400);
   }
   for(const invalid of [{name:"fake"},{actor:"other"},{person:99},{version:0},{op:"DELETE"}])
     assert.equal((await postBD({...assignment,...invalid})).status,400);
   const change={id:job.id,revision:"14",version:2,op:"DELETE_TASK",index:0,note:"Test",confirm:"U-BD-0001"};
   for(const invalid of [{note:" "},{index:-1},{confirm:""},{person:7},{actor:"other"},{op:"DELETE_BD"}])
     assert.equal((await postBD({...change,...invalid})).status,400);
   console.log("PASS breakdown authorization, paging, role isolation and server-bound identity");
   const pmUrl=base+"/U-SYS-001/assets/U-Z-001/preventive";
   const postPM=p=>fetch(pmUrl,{method:"POST",headers,body:JSON.stringify(p)});
   const pp={op:"CREATE",id:job.id,revision:"14",kind:"PP",title:"Air",due:"2028-02-29",months:3,
     steps:[{title:"Check",minutes:5},{title:"Read",minutes:10}]};
   assert.equal((await fetch(pmUrl)).status,401);
   assert.equal((await fetch(pmUrl+"?kind=XX",{headers})).status,400);
   assert.equal((await fetch(pmUrl+"?page=1",{headers})).status,200);
   assert.equal((await postPM(pp)).status,200);
   for(const invalid of [{months:0},{due:"2027-02-29"},{steps:[]},{actor:"other"},{kind:"PM"},
     {steps:[{title:"Check",minutes:15,log:{}}]},{steps:[{title:" ",minutes:15}]}]){
     assert.equal((await postPM({...pp,...invalid})).status,400);
   }
   const complete={op:"DONE",id:job.id,revision:"14",version:1,index:0,person:7,actual:10,note:""};
   assert.equal((await postPM(complete)).status,200);
   assert.equal((await postPM({...complete,person:99})).status,400);
   assert.equal((await postPM({...complete,name:"other"})).status,400);
   assert.equal((await postPM({op:"CLOSE",id:job.id,revision:"14",version:1})).status,409);
   console.log("PASS preventive permissions, role isolation, validation, paging and incomplete visit");
   const planner=mapping.issue(42,"planner");
   assert.equal(planner.utilitiesPlannerTasks,true);
   const sendWith=(session,url,data)=>fetch(url,{method:"POST",
     headers:{...headers,Authorization:"Bearer "+session.utilitiesToken},body:JSON.stringify(data)});
   const tech=mapping.issue(7,"technician");
   const reopen={op:"REOPEN",id:job.id,revision:"14",version:2,kind:"PM",cycle:1,reason:"Correction"};
   assert.equal((await sendWith(planner,pmUrl,reopen)).status,200);
   assert.equal((await sendWith(planner,pmUrl,{...reopen,kind:"PP"})).status,403);
   assert.equal((await sendWith(tech,pmUrl,reopen)).status,403);
   assert.equal((await postPM({...reopen,kind:"PP"})).status,200);
   assert.equal((await postPM({...reopen,reason:" "})).status,400);
   assert.equal((await postPM({...reopen,actorRole:"admin"})).status,400);
   for(const executedAt of ["bad",null,new Date(Date.now()+3600000).toISOString()])
     assert.equal((await postPM({...complete,executedAt})).status,400);
   assert.equal((await postPM({...complete,executedAt:"2024-01-30T23:15:00.000Z"})).status,200);
   const systemURL=base+"/U-SYS-001/assets/U-SYS-001/preventive";
   const gasURL=systemURL.replaceAll("U-SYS-001","U-SYS-004")+"?kind=history";
   const gas=await fetch(gasURL,{headers});
   assert.equal((await gas.json()).history,2);
   for(const [role,status] of [[planner,200],[tech,403]]){
     const result=await fetch(gasURL,{headers:{Authorization:"Bearer "+role.utilitiesToken}});
     assert.equal(result.status,status);
   }
   assert.equal(gasReads,1);
   const systemPlan={...pp,startTime:"09:00",steps:pp.steps.map(s=>({...s,impact:"safety",areas:["U-Z-001"]}))};
   assert.equal((await sendWith(planner,systemURL,systemPlan)).status,403);
   assert.equal((await sendWith(tech,systemURL,systemPlan)).status,403);
   assert.equal((await postPM(systemPlan)).status,400);
   const sendPlan=data=>fetch(systemURL,{method:"POST",headers,body:JSON.stringify(data)});
   assert.equal((await sendPlan(systemPlan)).status,200);
   assert.equal((await sendPlan(pp)).status,400);
   assert.equal((await sendPlan({...systemPlan,startTime:"29:20"})).status,400);
   assert.equal((await sendPlan({...systemPlan,steps:[{...systemPlan.steps[0],areas:[]}]})).status,400);
   assert.equal((await (await fetch(systemURL,{headers})).json()).areas[0].code,"U-Z-001");
   const pdf=Buffer.from("%PDF-1.7\n%%EOF").toString("base64");
   let stored;
   const store={upload:async doc=>{stored=doc.key},remove:async()=>{stored=null}};
   const values=[null,null,{filename:"test.pdf",pdf}];
   await uploadVisit(store,values,async()=>assert.equal(values[2].document.key,stored));
   assert.ok(stored&&!values[2].pdf);
   await assert.rejects(uploadVisit(store,[null,null,{filename:"test.pdf",pdf}],async()=>{throw Object.assign(Error(),{code:"P5201"})}));
   assert.equal(stored,null);
   console.log("PASS system coverage DTO, admin-only setup and simulated visit storage");
   const assignPM={op:"ASSIGN",id:job.id,revision:"14",version:1,index:-1,person:7};
   assert.equal((await sendWith(tech,pmUrl,assignPM)).status,403);
   assert.equal((await sendWith(planner,pmUrl,assignPM)).status,200);
   assert.equal((await sendWith(planner,pmUrl,{...assignPM,person:null,index:0})).status,200);
   assert.equal((await sendWith(planner,pmUrl,{...assignPM,person:99})).status,400);
   const simple={id:job.id,revision:"14",version:1};
   for(const [path,payload] of [[orders,done],[orders,{...job,op:"EDIT",version:1}],
     [orders,{...simple,op:"UNDO"}],[pmUrl,complete],[pmUrl,{...simple,op:"UNDO",index:0}],
     [bdUrl,{...simple,op:"DONE",index:0,workStart:historical.workStart,workEnd:historical.workEnd,note:"Repair"}]]){
     assert.equal((await sendWith(tech,path,payload)).status,403);
     assert.equal((await sendWith(planner,path,payload)).status,200);
   }
   for(const [path,ops] of [[orders,["CREATE","DELETE"]],[pmUrl,["CREATE","CLOSE","EDIT"]],
      [bdUrl,["CREATE","START","REOPEN","RESTORE","DELETE_BD","DELETE_TASK","ASSIGN","HISTORY_TASK","UNDO","EDIT"]],
      [base,["EDIT"]],[base+"/U-SYS-001/mapping",["EDIT","DONE"]]]){
     for(const op of ops)assert.equal((await sendWith(planner,path,{op})).status,403);
   }
   const ph={Authorization:"Bearer "+planner.utilitiesToken};
   assert.equal((await fetch(bdUrl+"?history=2",{headers:ph})).status,403);
   assert.equal((await fetch(url,{headers:ph})).status,403);
   console.log("PASS Planner task operations, blocked lifecycle, registry and technician writes");
   admin=false;
   assert.equal((await postJob(job)).status,403);
   assert.equal((await send(area)).status,401); // The rejected session was invalidated.
   assert.equal(saves,7);
   console.log("PASS mapping permissions, approval, DTO validation, stale and in-use links");
 }finally{ms.close();}
 let calls=0;
 admin=true;
 const writer=mountUtilities(writeApp,{async query(){return {rowCount:admin?1:0}}},writeEnv,
   async config=>({on(){},async query(sql,args){
     if(sql===systemsSQL) return {rows:[]};
     assert.equal(config.user,"astir_utilities_writer");
     assert.equal(sql,saveSystemSQL);
     assert.equal(args[5],"technician:42");
     calls++;
     if(args[1]==="Taken")throw {code:"23505",constraint:"systems_name_uq"};
     if(args[1]==="Stale")throw {code:"P5201"};
     if(args[0])assert.deepEqual(args.slice(3,5),["Water",null]);
     return {rows:[{code:args[0]||"U-SYS-006"}]};
   }}));
 const live=writeApp.listen(0,"127.0.0.1");
 try{
   await once(live,"listening");
   const url="http://127.0.0.1:"+live.address().port+"/api/utilities/systems";
   const token=writer.issue(42,"admin").utilitiesToken;
   assert.equal((await fetch(url+"/U-SYS-001/assets/U-M-001/profile")).status,404);
   assert.equal((await fetch(url+"/U-SYS-001/assets/U-M-001/planned")).status,404);
   assert.equal((await fetch(url+"/U-SYS-001/assets/U-M-001/breakdowns")).status,404);
   assert.equal((await fetch(url+"/U-SYS-001/assets/U-M-001/preventive")).status,404);
   assert.equal((await fetch(url+"/U-SYS-001/mapping",{method:"POST"})).status,404);
   const payload={name:"Water",description:""};
   const send=(data,path="",auth=token)=>fetch(url+path,{method:path?"PATCH":"POST",
     headers:{Authorization:"Bearer "+auth,"Content-Type":"application/json"},body:JSON.stringify(data)});
   assert.equal((await send(payload,"","fake")).status,401);
   assert.equal((await send({...payload,icon:"air"})).status,400);
   assert.equal((await send({...payload,actor:"fake"})).status,400);
   assert.equal((await send(payload,"/U-SYS-006")).status,400);
   assert.equal((await send(payload,"/F-SYS-003")).status,400);
   assert.equal(calls,0);
   assert.equal((await send(payload)).status,201);
   assert.equal((await send({...payload,name:"Taken"})).status,409);
   const patch={...payload,previous:{name:"Water",description:null},name:"New"};
   assert.equal((await send(patch,"/U-SYS-006")).status,200);
   assert.equal((await send({...patch,name:"Stale"},"/U-SYS-006")).status,409);
   admin=false;
   assert.equal((await send(payload)).status,403);
   assert.equal(calls,4);
   console.log("PASS writer authorization, actor binding, input validation, create, edit and conflicts");
 }finally{live.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
