// Optional integration test. Only loopback and the pgadmin.cjs in-memory registry.
const assert=require("node:assert/strict");
const express=require("express");
const {once}=require("node:events");
const path=require("node:path");
const puppeteer=require("puppeteer-core");
module.exports=async({db,asRole,system,child,zone,revision,areaRevision})=>{
 const {mountUtilities}=await import("../utilities.js");
 const {linkSQL,productionHistorySQL,utilityHistorySQL}=await import("../equipmentHistory.js");
 let linked=true;
 const app=express();
 app.use(express.json());
 const conn="postgres://astir_utilities_reader:mock@example.invalid/astircmms";
 const api=mountUtilities(app,{async query(q){
   if(q.text===productionHistorySQL){
     assert.deepEqual(q.values,[3,"1697","DSDX 243"]);
     return {rows:[{id:3,work:[{title:"Production check",at:"2026-01-01"}],visits:[{id:10,title:"Annual",steps:5,files:1}]}]};
   }
   return q.text.includes("id::int AS id")?{rows:[{id:7,name:"Local technician"}]}:{rowCount:1};
 }},{UTILITIES_TEAM_READ:"true",UTILITIES_PLANNER_TASK_WRITES:"true",UTILITIES_UNIFIED_TASKS:"true",UTILITIES_UNIFIED_DEFAULT_ROLES:"admin,planner,technician",UTILITIES_ENABLED:"true",UTILITIES_DATABASE_URL:conn,UTILITIES_WRITER_DATABASE_URL:conn.replace("_reader","_writer"),
   UTILITIES_SYSTEM_WRITES:"true",UTILITIES_MAPPING_ENABLED:"true",UTILITIES_INVENTORY_ENABLED:"true",
   UTILITIES_PROFILES_ENABLED:"true",UTILITIES_PLANNED_ENABLED:"true",UTILITIES_PREVENTIVE_ENABLED:"true",UTILITIES_BREAKDOWNS_ENABLED:"true",
   UTILITIES_TECHNICIAN_DONE:"true",UTILITIES_EQUIPMENT_HISTORY:"true"},
   async config=>({on(){},async connect(){
     await asRole(config.user);
     return {query:(sql,args)=>db.query(sql,args),release(){}};
   },async query(sql,args){
     if(sql===linkSQL)return {rows:linked?[{production_id:3,serial_number:"1697",production_model:"DSDX 243",revision}]:[]};
     if(sql===utilityHistorySQL)return {rows:[{work:[{title:"Local check",at:"2026-12-01",kind:"Planned"}]}]};
     await asRole(config.user);return db.query(sql,args);
   }}));
 const periods=[];
 app.get("/executions",(req,res)=>{
   periods.push(req.query);
   res.json([{id:17,task:"Recent execution",machine:"Machine A",executed_at:new Date().toISOString()}]);
 });
 app.get("/",(_,res)=>res.send('<body class="cmms-authenticated" data-role="admin" data-workspace-theme="modern"><div id="tab-tasks"><table id="tasksTable"><tbody></tbody></table><span id="kpiDone">0</span></div><div class="main-tabs"></div><div id="utility-panel"></div></body>'));
 const server=app.listen(0,"127.0.0.1");
 let browser;
 try{
   await once(server,"listening");
   const origin="http://127.0.0.1:"+server.address().port;
   browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,
     args:["--disable-background-networking","--disable-sync","--no-first-run"]});
   const page=await browser.newPage();
   const errors=[];
   page.on("pageerror",err=>errors.push(err.message));
   await page.setRequestInterception(true);
   page.on("request",r=>r.url().startsWith(origin+"/")?r.continue():r.abort());
   await page.setViewport({width:1360,height:940});
   await page.goto(origin);
   const root=path.resolve(__dirname,"../../../frontend");
   for(const name of ["utilityExecution","unifiedTasks","utilities","utilityProfile","utilityPlanned","utilityPreventive","utilityBreakdowns"]){
     if(name!=="utilityExecution")await page.addStyleTag({path:path.join(root,"css",name+".css")});
     await page.addScriptTag({path:path.join(root,"js/features",name+".js")});
   }
   await page.evaluate(({token,system,child,zone,revision,areaRevision})=>{
     window.originalFetch=window.fetch;
     window.API=location.origin;
     window.currentUserRole="admin";
     localStorage.cmmsRole="admin";localStorage.cmmsTechnicianId="42";
     window.createUtilitiesPanel=(...args)=>{window.profileClient=args[4]};
     window.state={tasksData:[{id:12,task:"Production check",machine_name:"Machine A"}]};
     window.isPreventive=()=>false;
     window.viewTask=id=>window.opened=id;
     window.astirUtilities.login({unifiedTasks:true,technician_id:42,role:"admin",utilitiesToken:token});
     document.querySelector("#utilities-open").click();
     const put=(p,tag,text)=>{const n=document.createElement(tag);n.textContent=text;p.append(n);return n};
     const button=(p,label,fn,cls="")=>{const b=put(p,"button",label);b.type="button";b.onclick=fn;b.className=cls;return b};
     window.showProfile=(area,readOnly=false)=>window.openUtilityProfile({
       panel:document.querySelector("#utility-panel"),row:{name:"Air",code:system},items:[],icon:()=>"",put,button,
       item:{name:area?"Network":"Compressor",location_name:"Litho",code:area?zone:child,
         revision:area?areaRevision:revision,kind:area?"AREA":"EQUIPMENT"},
       request:window.profileClient,readOnly
     });
     window.showProfile(false);
   },{token:api.issue(42,"admin").utilitiesToken,system,child,zone,revision,areaRevision});
   const wait=s=>page.waitForSelector(s,{timeout:4000});
   const click=async s=>{
     try{await wait(s);await page.click(s)}
     catch(e){throw new Error(s+" "+e.message+" "+errors.join(",")+" "+await page.evaluate(()=>document.body.innerText.slice(-250)))}
   };
   const open=async()=>{
     await page.waitForFunction(()=>[...document.querySelectorAll(".up-tabs button")].some(b=>b.textContent==="Preventive"),{timeout:4000});
     await click(".up-tabs button:nth-last-child(2)");await wait(".pm-work");
   };
   const submit=async()=>{
     await click(".pm-dialog [type=submit]");
     await page.waitForSelector(".pm-dialog",{hidden:true,timeout:4000});
     await wait(".pm-message");
   };
   const finish=async()=>{
     await click(".pm-done");
     assert.match(await page.$eval(".ut-execution-time input",n=>n.value),/^\d{4}-\d\d-\d\dT/);
     await page.$eval(".ut-execution-time input",n=>{n.value="2024-01-31T01:15";n.dispatchEvent(new Event("input"))});
     await click(".ut-execution-time button");
     await page.select(".pm-dialog select","7");await submit();
   };
   const bdOpen=async()=>{
     await page.waitForFunction(()=>document.querySelector(".up-tabs button:last-child")?.textContent==="Breakdowns",{timeout:4000});
     await click(".up-tabs button:last-child");
     await wait(".ub-active");
   };
   const submitBD=async()=>{
     await click(".ub-dialog [type=submit]");
     await page.waitForSelector(".ub-dialog",{hidden:true,timeout:4000});
     await wait(".ub-message");
   };
   await wait(".up-card .up-link");
   await click(".up-card .up-link");
   await wait(".uh-entry");
   assert.deepEqual(await page.$$eval(".uh-source",nodes=>nodes.map(n=>n.textContent)),["Utilities","Production"]);
   await click(".uh-menu button:last-child");
   assert.match(await page.$eval(".uh-list",n=>n.textContent),/Συνημμένα · 1/);
   linked=false;
   for(const role of ["admin","planner","technician"]){
     const res=await fetch(origin+"/api/utilities/systems/"+system+"/assets/"+child+"/equipment-history",
       {headers:{Authorization:"Bearer "+api.issue(42,role).utilitiesToken}});
     assert.equal(res.status,role==="admin"?404:403);
   }
   await page.evaluate(()=>document.querySelector(".up-view").close());
   await page.waitForSelector(".up-view",{hidden:true});
   await page.evaluate(()=>window.showProfile(false));
   await open();
   await click(".pm-new");
   await page.select(".pm-dialog [name=unit]","years");
   await page.type("[name=title]","Annual <air>");
   await click(".pm-add");
   await page.evaluate(()=>document.querySelectorAll("[name=step]").forEach((el,i)=>el.value="Check "+i));
   await submit();
   assert.equal(await page.$eval(".pm-title",e=>e.textContent),"Annual <air>");
   assert.match(await page.$eval(".pm-card",e=>e.textContent),/Κάθε έτος/);
   assert.equal(await page.$eval(".pm-close",e=>e.disabled),true);
   await finish();await click(".pm-undo");await submit();
   await finish();
   await click(".pm-bulk");
   assert.equal((await page.$$(".pp-bulk-list input[type=checkbox]")).length,2);
   await click(".pp-bulk form > button");
   await page.select(".pp-bulk select","7");
   page.once("dialog",dialog=>dialog.accept());
   await click(".pp-bulk button[type=submit]");
   await page.waitForSelector(".pp-bulk",{hidden:true,timeout:5000});
   await click(".pm-close:not([disabled])");await submit();
   assert.equal(await page.$eval(".pm-title",e=>e.textContent),"Annual <air>");
   await page.evaluate(()=>{
     window.open=()=>({document:document.implementation.createHTMLDocument(),print(){
       window.printed=this.document.body.textContent;
       if(this.document.title==="astir-cmms_TasksReport")window.scheduleHTML=this.document.documentElement.outerHTML;
     }});
   });
   await click(".pm-print");
   assert.match(await page.evaluate(()=>window.printed),/Local technician/);
   await bdOpen();
   await click(".ub-new");
   await page.type(".ub-dialog [name=title]","Air fault");
   await page.$eval(".ub-dialog [name=at]",input=>input.value="2025-03-01T10:00");
   await submitBD();
   await click(".ub-START");await submitBD();
   await click(".ub-RESTORE");
   await page.type(".ub-dialog [name=note]","Pilot check");
   await click(".ub-add");
   await page.select(".ub-dialog select","LINE");
   await page.type(".ub-dialog [name=line]","Litho");
   await page.evaluate(()=>{
     const input=document.querySelector(".ub-dialog [name=at]");
     const at=new Date("2025-03-01T10:30");
     input.value=document.querySelector(".ub-dialog [name=end]").value=new Date(+at-at.getTimezoneOffset()*60000).toISOString().slice(0,23);
   });
   await page.click("[name=reviewed]");
   await submitBD();
   await click(".ub-print");
   assert.match(await page.evaluate(()=>window.printed),/Litho/);
   await click(".up-footer button:last-child");
   await page.waitForFunction(()=>!document.querySelector(".up-view"),{timeout:4000});
   await page.setViewport({width:375,height:760});
   await page.evaluate(()=>{document.body.dataset.workspaceTheme="classic";window.showProfile(true)});
   await open();
   await click('[data-kind="PM"]');await wait('[data-kind="PM"][aria-pressed=true]');await click(".pm-new");
   await page.select(".pm-dialog [name=unit]","frequency_hours");
   await page.$eval(".pm-dialog [name=interval]",n=>{n.value="480";n.dispatchEvent(new Event("input"))});
   assert.match(await page.$eval(".pm-dialog",n=>n.textContent),/28 ημέρες/);
   await page.type("[name=title]","Network log");await submit();
   await page.waitForFunction(()=>document.querySelector(".pm-card")?.textContent.includes("480 h"),{timeout:4000});
   assert.ok(await page.$eval(".up-view",e=>e.scrollWidth<=e.clientWidth));
   await finish();
   await bdOpen();
   await click(".ub-new");
   await page.type(".ub-dialog [name=title]","Network fault");
   await page.$eval(".ub-dialog [name=at]",input=>input.value="2025-03-02T10:00");
   await submitBD();
   await click(".ub-START");await submitBD();
   await click(".ub-ASSIGN");
   await page.select(".ub-dialog select","7");
   await page.type(".ub-dialog [name=title]","Repair");
   await submitBD();
   await click(".ub-DONE");
   const workHours=async(a,b)=>page.evaluate((a,b)=>{
     for(const [key,value] of [["workStart",a],["workEnd",b]]){
       const el=document.querySelector(".ub-dialog [name="+key+"]");
       el.value="2025-03-02T"+value;
       el.dispatchEvent(new Event("input"));
     }
   },a,b);
   await workHours("09:55","10:30");
   assert.equal(await page.$eval(".ub-dialog form",f=>f.checkValidity()),false);
   await workHours("10:00","10:30");
   assert.match(await page.$eval(".ub-duration",e=>e.textContent),/30 min/);
   await page.type(".ub-dialog [name=note]","Fixed");
   await submitBD();
   await click(".ub-RESTORE");
   await page.type(".ub-dialog [name=note]","Redundant supply");
   await page.$eval(".ub-dialog [name=at]",input=>input.value="2025-03-02T11:00");
   await page.click("[name=reviewed]");
   await submitBD();
   await click(".ub-CLOSE");await submitBD();
   await click(".ub-VERIFY");
   await page.type(".ub-dialog [name=note]","Checked");await submitBD();
   await click(".ub-HISTORY_TASK");
   await page.type(".ub-dialog [name=title]","Follow-up check");
   await page.select(".ub-dialog [name=person]","7");
   await page.type(".ub-dialog [name=note]","Checked air");
   await workHours("10:15","10:45");
   await click(".ub-dialog [type=submit]");
   await wait(".ub-dialog .ub-error:not(:empty)");
   await workHours("10:30","10:55");
   await submitBD();
   await click(".ub-print");
   assert.match(await page.evaluate(()=>window.printed),/25 min/);
   assert.match(await page.evaluate(()=>window.printed),/Redundant supply/);
   const change=async op=>{
     const confirm=await page.$eval(".ub-badge",n=>n.textContent);
     await click(".ub-"+op);
     await page.type(".ub-dialog [name=note]","Test correction");
     await page.type(".ub-dialog [name=confirm]",confirm);
     await submitBD();
   };
   await change("DELETE_TASK");
   await click(".ub-print");
   assert.doesNotMatch(await page.evaluate(()=>window.printed),/Repair/);
   await change("DELETE_BD");
   await wait(".ub-RECOVER_BD");
   assert.equal(await page.$(".ub-print,.ub-REOPEN,.ub-RECOVER_TASK"),null);
   await change("RECOVER_BD");
   await click(".ub-card details:last-of-type summary");
   await change("RECOVER_TASK");
   await click(".ub-print");
   assert.match(await page.evaluate(()=>window.printed),/Repair/);
   assert.ok(await page.$eval(".up-view",e=>e.scrollWidth<=e.clientWidth));
   await click(".up-footer button:last-child");
   await page.waitForFunction(()=>!document.querySelector(".up-view"),{timeout:4000});
   await page.evaluate(()=>window.showProfile(true,true));
   await open();await click('[data-kind="history"]');await wait(".pm-print");
   assert.equal(await page.$eval(".pm-title",e=>e.textContent),"Network log");
   await click(".pm-print");
   assert.match(await page.evaluate(()=>window.printed),/480 h · 28 ημ/);
   await click('[data-kind="PM"]');await wait(".pm-line");
   assert.equal(await page.$(".pm-new,.pm-done,.pm-undo"),null);
   await bdOpen();
   await click(".ub-history");await wait(".ub-print");
   assert.equal(await page.$(".ub-new,.ub-REOPEN,.ub-DELETE_BD,.ub-DELETE_TASK,.ub-deleted"),null);
   console.log("PASS Chrome Utilities area breakdown, task, restore, close, verify, print and read-only");
   await click(".up-footer button:last-child");
   await page.evaluate(()=>document.getElementById("utility-panel").remove());
   await click(".ux-switch");
   await page.waitForFunction(()=>document.querySelector("#ux-status").textContent==="",{timeout:5000});
   assert.ok(await page.$eval("#unified-tasks",e=>e.scrollWidth<=e.clientWidth));
   await page.setViewport({width:1360,height:940});
   await page.evaluate(()=>document.body.dataset.workspaceTheme="modern");
   // Check filters against local Production fixtures.
   await page.evaluate(()=>{
     const task={status:"Planned",asset_id:1,is_planned:true,line_code:"F4",machine_name:"Machine A",technician_name:"Test tech"};
     window.state.techniciansData=[{name:"Test tech",id:9,active:true}];
     window.loadTasks=async()=>{};
     window.state.tasksData=[{...task,id:12,task:"Check A",due_date:"2020-01-01"},
       {...task,id:13,task:"Check B"},{...task,id:14,asset_id:2,line_code:"F5",machine_name:"Machine B",technician_name:null},
       {...task,id:15,scheduled_maintenance_id:2}];
     document.querySelector("#tasksTable tbody").append(document.createElement("tr"));
   });
   assert.equal(await page.$(".ux-check,#ux-bulk"),null);
   await click("#ux-sources button:nth-child(2)");
   await page.select("#ux-group","P:F4");
   assert.equal(await page.$eval("#ux-stats b",e=>e.textContent),"3");
   await page.select("#ux-group","");
   await page.select("#ux-assignee","unknown");
   assert.equal(await page.$eval("#ux-stats b",e=>e.textContent),"1");
   await page.select("#ux-assignee","");
   await page.evaluate(()=>{
     const tasks=window.state.tasksData;
     window.state.tasksData=tasks.concat(Array.from({length:23},(_,i)=>({
       ...tasks[0],id:100+i,task:"Inspection <test> "+i,duration_min:10,line_code:i===22?"F5":"F4",
       section:"Compressor",unit:"Controller",type:"ΕΛΕΓΧΟΣ"
     })));
     document.querySelector("#tasksTable tbody").append(document.createElement("tr"));
   });
   await page.select("#ux-group","P:F4");
   await page.type("#ux-search","Inspection");
   await page.waitForFunction(()=>document.querySelector("#ux-stats b").textContent==="22",{timeout:4000});
   await click("#ux-print");
   const schedule=await page.evaluate(()=>window.printed);
   assert.match(schedule,/Inspection <test> 21/);
   assert.match(schedule,/3 h 40 min/);
   assert.doesNotMatch(schedule,/Inspection <test> 22|Check A|Machine B/);
   const sheet=await browser.newPage();
   await sheet.setViewport({width:710,height:1000});
   await sheet.setContent(await page.evaluate(()=>window.scheduleHTML));
   assert.equal(await sheet.$$eval("tbody tr",rows=>rows.length),22);
   assert.deepEqual(await sheet.$$eval("tbody tr:first-child td",cells=>cells.map(c=>c.textContent).slice(0,6)),
     ["Compressor","Controller","Inspection <test> 0Task #100 · Test tech","ΕΛΕΓΧΟΣPlanned","Overdue","01/01/2020"]);
   assert.match(schedule,/Σύνολο LINE · 22/);
   assert.ok(await sheet.evaluate(()=>document.body.scrollWidth<=document.body.clientWidth));
   const pdf=await sheet.pdf({format:"A4",preferCSSPageSize:true});
   const pages=Buffer.from(pdf).toString("latin1").match(/\/Type\s*\/Page\b/g)?.length;
   assert.ok(pages>=2);
   await sheet.close();
   console.log("PASS filtered schedule, literal text, total duration and A4 PDF pages",pages);
   await click("#ux-reset");
   await page.evaluate(()=>{
     window.state.tasksData=window.state.tasksData.slice(0,1);
     document.querySelector("#tasksTable tbody").append(document.createElement("tr"));
   });
   await page.waitForFunction(()=>!document.querySelector("#ux-status").textContent,{timeout:4000});
   await click("#ux-history");
   await page.waitForFunction(()=>!document.querySelector("#ux-hStatus").textContent,{timeout:4000});
   await click('#ux-hResults button[aria-label^="Print U-PM-"]');
   assert.match(await page.evaluate(()=>window.printed),/U-PM-/);
   assert.match(await page.evaluate(()=>window.printed),/Local technician/);
   assert.doesNotMatch(await page.evaluate(()=>window.printed),/Recent execution/);
   assert.ok(periods[0].since&&periods[0].until);
   const elapsed=(Date.parse(periods[0].until)-Date.parse(periods[0].since))/3600000;
   assert.ok(Math.abs(elapsed-168)<=1);
   await click("#ux-close");
   // Block the second network response. The session cache should draw immediately.
   await page.evaluate(()=>{
     const original=window.fetch;
     const gate=new Promise(resolve=>window.releaseHistory=resolve);
     window.fetch=async(...args)=>{
       if(String(args[0]).includes("/executions"))await gate;
       return original(...args);
     };
   });
   await click("#ux-history");
   assert.match(await page.$eval("#ux-hResults",n=>n.textContent),/Recent execution/);
   assert.equal(await page.$eval("#ux-hPrint",n=>n.disabled),true);
   await page.select("#ux-days","30");
   await page.evaluate(()=>window.releaseHistory());
   await page.waitForFunction(()=>!document.querySelector("#ux-hStatus").textContent,{timeout:4000});
   assert.ok(Math.abs((Date.parse(periods.at(-1).until)-Date.parse(periods.at(-1).since))/3600000-720)<=1);
   await click("#ux-close");
   await page.evaluate(()=>{
     window.undoExecution=async id=>{window.undone=id;return true};
     const original=window.fetch;
     window.fetch=(url,options)=>window.undone&&String(url).includes("/executions")
       ?Promise.resolve(new Response("[]")):original(url,options);
   });
   await click("#ux-history");
   await page.waitForFunction(()=>!document.querySelector("#ux-hStatus").textContent,{timeout:4000});
   await click('#ux-hResults button[title="Undo"]:not([aria-label])');
   await page.waitForFunction(()=>window.undone===17&&!document.querySelector("#ux-hStatus").textContent&&
     !document.querySelector("#ux-hResults").textContent.includes("Recent execution"),{timeout:4000});
   await click("#ux-close");
   await page.evaluate(()=>{window.undone=null});
   console.log("PASS history default range, immediate cached reopen, period change and undo invalidation");

   await page.type("#ux-search","Machine A");
   assert.equal(await page.$$eval("#ux-results .ux-asset",els=>els.length),1);
   await click("#ux-reset");
   await click("#ux-sources button:nth-child(2)");
   await click("#ux-results .ux-actions button");
   assert.equal(await page.evaluate(()=>window.opened),12);
   await click("#ux-sources button:last-child");
   await click("#ux-types button:last-child");
   await click("#ux-print");
   assert.match(await page.evaluate(()=>window.printed),/U-PP-/);
   assert.doesNotMatch(await page.evaluate(()=>window.printed),/Machine A|U-BD-/);
   await click("#ux-results .ux-actions button");
   await wait("#utility-panel .ux-focus");
   await click("#utility-panel header button");
   const beforeUtilities=periods.length;
   await click("#ux-stats button:last-child");
   await wait("#ux-hResults .ux-asset");
   await page.waitForFunction(()=>!document.querySelector("#ux-hStatus").textContent,{timeout:4000});
   assert.equal(periods.length,beforeUtilities);
   assert.equal(await page.$eval("#ux-days",el=>el.value),"all");
   await click("#ux-hSources button:nth-child(2)");
   await page.waitForFunction(()=>!document.querySelector("#ux-hStatus").textContent,{timeout:4000});
   assert.equal(periods.length,beforeUtilities+1);
   assert.deepEqual({...periods.at(-1)},{});
   await click("#ux-hSources button:last-child");
   await click("#ux-hResults .ux-actions button");
   await wait("#utility-panel .ux-focus");
   await click("#utility-panel header button");
   await click("#ux-close");
   // This browser fixture predates 104. Simulate its PM capability and verify the POST.
   await page.evaluate(()=>{
     const fetchBefore=window.fetch;
     window.fetch=async(url,options)=>{
       if(String(url).endsWith("/preventive")&&options?.method==="POST"){
         window.pmUndo=JSON.parse(options.body);
         return new Response(JSON.stringify({number:1}));
       }
       const response=await fetchBefore(url,options);
       if(!String(url).includes("/workspace?history=1"))return response;
       const data=await response.json();
       for(const row of data.rows)if(row.title==="Network log")row.reopen_version=12;
       if(window.pmUndo)data.rows=data.rows.filter(row=>row.title!=="Network log");
       return new Response(JSON.stringify(data));
     };
   });
   await click("#ux-history");
   await click('#ux-hResults button[aria-label^="Undo U-PM-"]');
   await page.type("#ux-info textarea","Wrong completion");
   await click("#ux-info button[type=submit]");
   await page.waitForFunction(()=>window.pmUndo&&!document.querySelector("#ux-info").open&&
     !document.querySelector("#ux-hStatus").textContent&&!document.querySelector("#ux-hResults").textContent.includes("Network log"),{timeout:4000});
   assert.deepEqual(await page.evaluate(()=>[pmUndo.op,pmUndo.kind,pmUndo.version,pmUndo.reason]),
     ["REOPEN","PM",12,"Wrong completion"]);
   await click("#ux-close");
   await page.evaluate(()=>{
     window.fetch=async()=>new Response(null,{status:503});
     window.state.tasksData=[...window.state.tasksData];
     document.querySelector("#tasksTable tbody").append(document.createElement("tr"));
   });
   await page.waitForFunction(()=>document.querySelector("#ux-status").textContent.includes("Production")||
     document.querySelector("#ux-status").textContent.length>40,{timeout:4000});
   await click("#ux-reset");
   assert.equal(await page.$$eval("#ux-results .ux-asset",els=>els.length),1);
   await click(".ux-switch");
   assert.equal(await page.$eval("#unified-tasks",e=>e.hidden),true);
   await page.evaluate(()=>window.astirUtilities.logout());
   assert.equal(await page.$(".ux-switch"),null);
   console.log("PASS Unified Tasks switch, Production isolation, Utilities PP detail, History, logout");
   await page.evaluate(()=>{
     const tab=document.getElementById("tab-tasks");
     tab.insertAdjacentHTML("afterbegin",'<section class="tasks-toolbar-panel"><button id="addTaskBtn">Production</button></section>');
     document.getElementById("addTaskBtn").onclick=()=>window.created=true;
   });
   for(const [role,id] of [["admin",42],["planner",8],["technician",7]]){
     let assignedRef;
     if(role==="technician"){
       const adminToken=api.issue(42,"admin").utilitiesToken;
       const tech=api.issue(7,"technician").utilitiesToken,other=api.issue(8,"technician").utilitiesToken;
       const post=async(token,body,path="breakdowns")=>(await fetch(origin+"/api/utilities/systems/"+system+"/assets/"+zone+"/"+path,{
         method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)
       })).status;
       const key={id:require("node:crypto").randomUUID(),revision:areaRevision};
       const at=new Date(Date.now()-3600000).toISOString();
       for(const action of [{op:"CREATE",title:"Test assignment",description:"",at},{op:"START",version:1},
           {op:"ASSIGN",version:2,person:7,title:"Assigned repair"}]){
         assert.equal(await post(adminToken,{...key,...action}),200);
       }
       const done={...key,op:"DONE",version:3,index:0,note:"Repair completed",workStart:at,workEnd:new Date(Date.parse(at)+600000).toISOString()};
       assert.equal(await post(other,done),409);
       assert.equal(await post(tech,{...done,index:1}),409);
       assert.equal(await post(tech,{...done,op:"VERIFY"}),403);
       assert.equal(await post(tech,done),200);
       assert.equal(await post(tech,done),409);
       const list=async()=> (await (await fetch(origin+"/api/utilities/workspace?history=0",{headers:{Authorization:"Bearer "+tech}})).json()).rows;
       const planned=(await list()).find(j=>j.kind==="Planned"&&j.execution);
       assignedRef="U-WO-"+String(planned.number).padStart(4,"0");
       const body={...planned.execution,op:"DONE",actual:15,comment:"Test"};
       const submit=async(token,data)=>(await fetch(origin+"/api/utilities/systems/"+planned.system_code+"/assets/"+planned.code+"/planned",{
         method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(data)
       })).status;
       assert.equal(await submit(tech,{...body,executedAt:new Date(Date.now()-8*86400000).toISOString()}),400);
       assert.equal(await submit(other,body),409);
       assert.equal(await submit(tech,{...body,person:8}),403);
       assert.equal(await submit(tech,{...body,version:body.version+1}),409);
       assert.equal(await submit(tech,{...body,op:"UNDO"}),403);
       const edit={...planned.execution,op:"EDIT",person:null,title:planned.title,notes:"",minutes:15,due:planned.due};
       assert.equal(await submit(adminToken,edit),200);
       assert.equal(await submit(tech,body),409);
       assert.ok((await list()).some(j=>j.kind==="Planned"&&j.number===planned.number&&!j.execution));
       assert.equal(await submit(adminToken,{...edit,person:7,version:edit.version+1}),200);
       assert.equal(await submit(tech,body),409);
     }
     await page.evaluate(({role,id,session})=>{
       document.getElementById("tab-tasks").style.display="none";
       document.body.dataset.workspaceTheme=role==="planner"?"classic":"modern";
       window.created=false;window.reads=0;
       window.fetch=(url,options)=>{
         if(String(url).includes("/workspace"))window.reads++;
         return window.originalFetch(url,options);
       };
       document.body.dataset.role=window.currentUserRole=localStorage.cmmsRole=role;
       localStorage.cmmsTechnicianId=String(id);
       window.astirUtilities.login({...session,role,technician_id:id});
     },{role,id,session:api.issue(id,role)});
     assert.equal(!!await page.$("#utilities-open"),["admin","planner"].includes(role));
     assert.equal(await page.$(".ux-switch"),null);
     assert.equal(await page.evaluate(()=>window.reads),0);
     await page.evaluate(()=>document.getElementById("tab-tasks").style.display="block");
     await page.waitForFunction(()=>window.reads===1&&document.querySelector("#ux-status")?.textContent==="",{timeout:4000});
     assert.equal(await page.$eval(".tasks-toolbar-panel",e=>getComputedStyle(e).display),"none");
     await click("#ux-add");
     if(role==="admin")await click("#ux-content button");
     assert.equal(await page.evaluate(()=>window.created),true);
     if(role==="admin"){
       await page.evaluate(()=>window.astirUtilities.logout());
       continue;
     }
     await click("#ux-sources button:last-child");
     const list=await page.$eval("#ux-results",n=>n.textContent);
     assert.match(list,/Wrong assignment/);
     assert.ok(list.includes("U-PP-"));
     assert.equal(await page.$eval("#ux-add",e=>e.hidden),false);
     if(role==="planner"){
       await click("#ux-types button:nth-child(2)");
       await click("#ux-results .ux-actions button");
       await wait(".wo-edit");
       assert.equal(await page.$(".wo-new"),null);
       const saveOrder=async()=>{
         await click(".wo-dialog [type=submit]");
         await page.waitForSelector(".wo-dialog",{hidden:true,timeout:4000});
       };
       await click(".wo-edit");await saveOrder();
       await click(".wo-done");await page.select(".wo-dialog select","7");await saveOrder();
       await click(".wo-undo");await saveOrder();
       await wait(".wo-edit");
       await click("#utility-panel header button");
       await page.waitForFunction(()=>!document.querySelector("#utility-panel")&&!document.querySelector("#ux-status").textContent,{timeout:4000});
       await click("#ux-types button:last-child");
       await click("#ux-results .ux-actions button");
       await wait(".pm-card");
       assert.ok(await page.$(".pm-done,.pm-undo"));
       assert.equal(await page.$(".pm-new,.pm-close"),null);
       await click("#utility-panel header button");
     }else{
       await click("#ux-results .ux-actions button");
       await wait("#ux-info[open]");
       assert.equal(await page.$("#utility-panel,.ux-execution"),null);
       await click("#ux-dismiss");
       await click("#ux-types button:nth-child(2)");
       await page.type("#ux-search",assignedRef);
       assert.match(await page.$eval("#ux-results",n=>n.textContent),/Filter/);
       await click("#ux-results .ux-actions button");
       await wait(".ux-execution");
       await click("#ux-content button");
       assert.match(await page.evaluate(()=>window.printed),/U-WO-/);
       await page.type(".ux-execution input[type=number]","19");
       await page.type(".ux-execution textarea","Technician completed");
       page.once("dialog",dialog=>dialog.accept());
       await click(".ux-execution button[type=submit]");
       await page.waitForFunction(()=>!document.querySelector("#ux-info").open&&!document.querySelector("#ux-status").textContent,{timeout:4000});
       assert.ok(!(await page.$eval("#ux-results",n=>n.textContent)).includes(assignedRef));
     }
     await click("#ux-stats button:last-child");
     await page.waitForFunction(()=>!document.querySelector("#ux-hStatus").textContent,{timeout:4000});
     assert.ok(await page.$eval("#ux-hResults",n=>n.textContent.includes("Network log")));
     if(role==="technician"){
       const history=await page.$eval("#ux-hResults",n=>n.textContent);
       assert.match(history,/Assigned repair/);
       assert.match(history,/Filter/);
       await asRole("astir_infra_inspector");
       const audit=await db.query(`SELECT actor_ref FROM infrastructure.audit_events
         WHERE entity_type='planned_tasks' AND changes->>'op'='DONE'
         AND changes->'after'->>'comment'='Technician completed'
         AND changes->'after'->>'performed_by'='7' AND changes->'after'->>'actual'='19'`);
       assert.deepEqual(audit.rows,[{actor_ref:"technician:7"}]);
       console.log("PASS assigned DONE, reassignment, stale writes, history and audit identity");
     }
     await click("#ux-close");
     if(role==="technician"){
       await page.evaluate(()=>window.fetch=async()=>new Response(null,{status:401}));
       await click("#ux-refresh");
       await wait("#utilities-session-notice");
       assert.notEqual(await page.$eval(".tasks-toolbar-panel",e=>getComputedStyle(e).display),"none");
     }
     await page.evaluate(()=>window.astirUtilities.logout());
     assert.equal(await page.$("#unified-tasks"),null);
     assert.equal(await page.$("#utilities-session-notice"),null);
   }
   console.log("PASS Chrome Planner and Technician read scopes, task summary, history and logout");
   assert.deepEqual(errors,[]);
   console.log("PASS Chrome → Express → in-memory registry, PP create/undo/close/print, PM auto-close, read-only reopen, mobile");
 }finally{if(browser)await browser.close();server.close()}
};
