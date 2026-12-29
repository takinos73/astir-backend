const puppeteer=require("puppeteer-core");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
async function run(){
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,
   args:["--disable-background-networking","--disable-sync","--no-first-run"]});
 try{
   const page=await browser.newPage();
   await page.setRequestInterception(true);
   page.on("request",r=>r.url().startsWith("file:")?r.continue():r.abort());
   const errors=[];
   page.on("pageerror",err=>errors.push(err.message));
   await page.setViewport({width:1330,height:920});
   await page.goto(pathToFileURL(path.resolve(__dirname,"../../../docs/audits/Utilities-Systems-Preview.html")).href);
   await page.waitForSelector("#utility-panel article",{timeout:3000});
   assert.equal(await page.$$eval("article",a=>a.length),5);
   const openAir=()=>page.click('button[data-code="U-SYS-001"]');
   await openAir();
   assert.equal(await page.$$eval('tbody tr',rows=>rows.length),4);
   if(process.env.UT_SCREEN) await page.screenshot({path:process.env.UT_SCREEN});
   await page.type('.ut-detail input','DEMO-03');
   assert.equal(await page.$$eval('tbody tr',rows=>rows.length),1);
   await page.click('.ut-kinds button:last-child');
   assert.equal(await page.$$eval('tbody tr',rows=>rows.length),2);
   await page.click('.ut-detail .ut-tools button');
   await page.waitForSelector('tbody tr',{timeout:2000});
   assert.equal(await page.$$eval('tbody tr',rows=>rows.length),2);
   await page.click('.ut-choices button:nth-child(2)');
   assert.match(await page.$eval('.ut-message',e=>e.textContent),/Δεν έχουν/);
   await page.click('.ut-back');
   await page.type("input","ψυξη");
   assert.equal(await page.$$eval("article",a=>a.length),1);
   await page.click(".ut-tools button");
   await page.waitForSelector("article",{timeout:2000});
   await page.keyboard.press("Escape");
   await page.waitForSelector("dialog",{hidden:true});
   await page.click("body>button:last-of-type");
   await page.setViewport({width:375,height:720});
   await openAir();
   await page.select('.ut-detail .ut-tools select','LOC-001');
   await page.waitForSelector('tbody tr',{timeout:2000});
   if(process.env.UT_SCREEN) await page.screenshot({path:process.env.UT_SCREEN+'.mobile.png'});
   await page.select('.ut-detail nav select','U-SYS-003');
   assert.equal(await page.$eval('.ut-hero h3',e=>e.textContent),'Heating');
   assert.ok(await page.$eval("dialog",e=>e.scrollWidth<=e.clientWidth));
   await page.evaluate(()=>document.querySelector("dialog").close());
   await page.waitForSelector("dialog",{hidden:true});
   await page.evaluate(()=>{
     document.body.innerHTML='<section class="main-tabs"></section>';
     document.body.className="cmms-authenticated";
     window.API="https://example.invalid";
     window.fetch=async()=>({ok:true,json:async()=>({systems:[]})});
   });
   await page.addStyleTag({path:path.resolve(__dirname,"../../../frontend/style.css")});
   await page.addStyleTag({path:path.resolve(__dirname,"../../../frontend/css/modern-ui.css")});
   await page.addScriptTag({path:path.resolve(__dirname,"../../../frontend/js/features/utilities.js")});
   await page.evaluate(()=>{
     const login=window.testInventoryLogin=role=>{
       window.currentUserRole=document.body.dataset.role=role;
       localStorage.setItem("cmmsRole",role);
       localStorage.setItem("cmmsTechnicianId","42");
       window.astirUtilities.login({role,technician_id:42,utilitiesToken:"mock",utilitiesReadOnly:role!=="admin"});
     };
     login("technician");
     if(document.querySelector("#utilities-open"))throw Error("Non-admin entry");
     login("planner");
     window.fetch=async url=>({ok:true,json:async()=>url.endsWith("/assets")?{assets:air}:{systems:demo,canManageSystems:true}});
   });
   await page.click("#utilities-open");
   await openAir();
   assert.equal(await page.$$eval("tbody tr",rows=>rows.length),4);
   assert.equal(await page.$(".ut-add,.um-tools,.ut-results button"),null);
   await page.evaluate(()=>document.querySelector("dialog").close());
   await page.waitForSelector("dialog",{hidden:true});
   await page.evaluate(()=>{
     window.fetch=async()=>({ok:true,json:async()=>({systems:[]})});
     window.testInventoryLogin("admin");
   });
   await page.click("#utilities-open");
   await page.waitForSelector("dialog[open]",{timeout:2000});
   assert.match(await page.$eval(".ut-status",e=>e.textContent),/Δεν υπάρχουν/);
   await page.evaluate(()=>{
     document.body.dataset.workspaceTheme="modern";
     window.fetch=async url=>({ok:true,json:async()=>url.endsWith("/assets")?{assets:air}:{systems:demo}});
   });
   await page.setViewport({width:1280,height:800});
   await page.click(".ut-overview .ut-tools button");
   await openAir();
   assert.equal(await page.$$eval("tbody tr",rows=>rows.length),4);
   assert.ok(await page.$eval("dialog",e=>e.scrollWidth<=e.clientWidth));
   if(process.env.UT_SCREEN) await page.screenshot({path:process.env.UT_SCREEN+'.app.png'});
   await page.evaluate(()=>window.fetch=async url=>url.endsWith("/assets")?{ok:false,status:503}:{ok:true,json:async()=>({systems:demo})});
   await page.click(".ut-detail .ut-tools button");
   await page.waitForFunction(()=>document.querySelector(".ut-message")?.textContent.includes("διαθέσιμη"),{timeout:2000});
   assert.equal(await page.$("tbody tr"),null);
   await page.click(".ut-back");
   assert.equal(await page.$(".ut-add"),null);
   await page.evaluate(()=>{
     window.fetch=async (url,options)=>{
       const reply=(status,data)=>({status,ok:status<300,json:async()=>data});
       if(!options.method) return reply(200,{systems:demo,canManageSystems:true});
       const data=JSON.parse(options.body);
       if(options.method==="POST"){
         if(data.name==="Heating") return reply(409,{error:"duplicate"});
         demo.push({...demo[1],...data,code:"U-SYS-006"});
       } else if(options.method==="PATCH" && url.endsWith("/U-SYS-006") && data.previous.name==="Water"){
         demo[5].description=data.description;
       } else return reply(400,{});
       return reply(200,{code:"U-SYS-006"});
     };
   });
   await page.click(".ut-overview .ut-tools button");
   await page.waitForSelector(".ut-add",{timeout:2000});
   await page.click(".ut-add");
   await page.type("[name=systemName]","Heating");
   const submit=()=>page.click(".ut-editor [type=submit]");
   await submit();
   assert.match(await page.$eval("#ut-error",e=>e.textContent),/ήδη/);
   await page.click("[name=systemName]",{clickCount:3});
   await page.keyboard.type("Water");
   await submit();
   await page.waitForSelector('[data-code="U-SYS-006"]',{timeout:2000});
   await page.evaluate(()=>document.body.dataset.workspaceTheme="classic");
   await page.setViewport({width:375,height:720});
   await page.click("article:last-child .ut-edit");
   assert.equal(await page.$eval(".ut-identity b",e=>e.textContent),"U-SYS-006");
   assert.ok(await page.$eval(".ut-editor",e=>e.scrollWidth<=e.clientWidth));
   await page.type(".ut-editor textarea","Test");
   await submit();
   await page.waitForFunction(()=>document.querySelector("article:last-child p")?.textContent==="Test",{timeout:2000});
   await page.addScriptTag({path:path.resolve(__dirname,"../../../frontend/js/features/utilityMapping.js")});
   await page.evaluate(()=>{
     document.body.dataset.workspaceTheme="modern";
     const registry={locations:[],systems:Object.fromEntries(demo.map(s=>[s.code,{links:{},history:[]}]))};
     const first=registry.systems[demo[0].code];
     const records=[];
     demo[0].equipment_count=demo[0].area_count=0;
     window.fetch=async(url,options)=>{
       const ok=data=>({ok:true,json:async()=>data});
       if(url.endsWith("/assets"))return ok({assets:records});
       if(!options.method)return ok(structuredClone({systems:demo,registry,canManageSystems:true}));
       if(!url.endsWith("/U-SYS-001/mapping"))throw Error("Wrong mapping endpoint");
       const data=JSON.parse(options.body);
       if(data.op==="LOCATION")registry.locations.push({name:data.name,code:"LOC-001",description:null});
       if(data.op==="LINKS")for(const key of data.locations)first.links[key]={equipment:0,areas:0};
       if(data.op==="AREA"){
         first.links[data.location].areas++;
         demo[0].area_count++;
         records.push({code:"U-Z-001",kind:"AREA",name:data.name,bounds:data.bounds,location_code:data.location,location_name:"Litho"});
       }
       return ok({code:"U-SYS-001"});
     };
   });
   await page.setViewport({width:1320,height:940});
   await page.click(".ut-overview .ut-tools button");
   await openAir();
   const click=s=>page.click(s);
   const tab=n=>click(".ut-kinds button:nth-child("+n+")");
   const save=()=>click(".um-dialog [type=submit]");
   await click(".um-add");
   await page.type(".um-dialog [name=name]","Litho");
   await save();
   await click(".um-toggle");
   await click(".um-actions .ut-primary");
   await tab(3);
   await click(".um-add");
   assert.equal(await page.$$eval(".um-dialog select option",opts=>opts.length),2);
   await page.select(".um-dialog [name=location]","LOC-001");
   await page.type(".um-dialog [name=name]","Air");
   await page.type(".um-dialog [name=bounds]","Network");
   await save();
   await page.waitForSelector(".ut-asset",{timeout:2500});
   await tab(1);
   assert.ok(await page.$(".um-locked"));
   assert.equal(await page.$(".um-toggle"),null);
   if(process.env.UT_SCREEN) await page.screenshot({path:process.env.UT_SCREEN+'.links.png'});
   await click(".um-matrix");
   await click(".um-scroll .um-yes");
   await page.evaluate(()=>document.body.dataset.workspaceTheme="classic");
   await page.setViewport({width:375,height:720});
   await tab(2);
   await click(".um-add");
   await page.select(".um-dialog [name=location]","LOC-001");
   assert.equal(await page.$$eval(".um-dialog [name=area] option",opts=>opts.length),2);
   assert.ok(await page.$eval(".um-dialog",e=>e.scrollWidth<=e.clientWidth));
   await page.keyboard.press("Escape");
   await tab(1);
   assert.ok(await page.$eval("#utility-panel",e=>e.scrollWidth<=e.clientWidth));
   console.log("PASS empty location registry, approvals, area creation, in-use lock, matrix, equipment form");
   await click(".ut-back");
   await page.evaluate(()=>{
     document.body.dataset.workspaceTheme="modern";
     const registry={inventory:true,locations:[{name:"Litho",code:"LOC-001"}],
       systems:Object.fromEntries(demo.map(s=>[s.code,{links:{"LOC-001":{equipment:0,areas:1}},history:[]}]))};
     const item={code:"U-Z-001",kind:"AREA",name:"Air",bounds:"Network",location_code:"LOC-001",location_name:"Litho",revision:"12"};
     demo[0].revision="14";
     window.fetch=async(url,options)=>{
       const ok=data=>({ok:true,json:async()=>structuredClone(data)});
       if(url.endsWith("/assets?inventory=1"))return ok({assets:[item]});
       if(!options.method)return ok({systems:demo,registry,canManageSystems:true});
       const data=JSON.parse(options.body);
       if(options.method==="PATCH"&&data.revision==="14")demo[0].icon=data.icon;
       else if(data.revision!==item.revision||data.code!==item.code)throw Error();
       else if(data.op==="EDIT"&&data.location===item.location_code)item.bounds=data.bounds;
       else if(["ARCHIVE","RESTORE"].includes(data.op)){
         item.archived_at=data.op==="ARCHIVE"?new Date().toISOString():null;
         demo[0].area_count=item.archived_at?0:1;
         item.in_use=!item.archived_at;
       }else throw Error();
       return ok({code:data.code||demo[0].code});
     };
   });
   await page.setViewport({width:1320,height:940});
   await click(".ut-overview .ut-tools button");
   await click("article .ut-edit");
   await click(".ut-icons button:nth-child(7)");
   await submit();
   assert.equal(await page.evaluate(()=>demo[0].icon),"power");
   await openAir();
   await click(".um-matrix");
   if(process.env.UT_SCREEN)await page.screenshot({path:process.env.UT_SCREEN+".matrix.png"});
   assert.equal(await page.$eval(".um-scroll th",e=>getComputedStyle(e).color),"rgb(20, 41, 68)");
   await page.keyboard.press("Escape");
   await tab(3);
   await click(".um-buttons button");
   assert.equal(await page.$eval(".um-dialog [name=bounds]",e=>e.value),"Network");
   await page.type(".um-dialog [name=bounds]"," extension");
   await save();
   assert.match(await page.$eval(".ut-results",e=>e.textContent),/extension/);
   await click(".um-buttons button:last-child");
   await save();
   await tab(5);
   await page.evaluate(()=>document.body.dataset.workspaceTheme="classic");
   await page.setViewport({width:375,height:720});
   await click(".um-content .um-row button");
   await save();
   await tab(3);
   assert.ok(await page.$(".um-buttons button:disabled"));
   assert.ok(await page.$eval("#utility-panel",e=>e.scrollWidth<=e.clientWidth));
   console.log("PASS icon selection, matrix contrast, edit, archive, zero active, restore, locked area");
   await page.addStyleTag({path:path.resolve(__dirname,"../../../frontend/css/utilityProfile.css")});
   await page.addStyleTag({path:path.resolve(__dirname,"../../../frontend/css/utilityPlanned.css")});
   await page.addStyleTag({path:path.resolve(__dirname,"../../../frontend/css/utilityPreventive.css")});
   await page.addScriptTag({path:path.resolve(__dirname,"../../../frontend/js/features/utilityPreventive.js")});
   await page.addScriptTag({path:path.resolve(__dirname,"../../../frontend/js/features/utilityExecution.js")});
   await page.addScriptTag({path:path.resolve(__dirname,"../../../frontend/js/features/utilityPlanned.js")});
   await page.addScriptTag({path:path.resolve(__dirname,"../../../frontend/js/features/utilityProfile.js")});
   await page.evaluate(()=>{
     const original=window.fetch;
     const profile={revision:"12",version:0,state:null,installed:null,photo:null,specs:null};
     let job;
     const ok=data=>({ok:true,json:async()=>structuredClone(data)});
     window.fetch=async(url,options)=>{
       if(url.includes("/assets/U-SYS-001/preventive")){
         const areas=["Station","Litho","Heating"].map((name,i)=>({name,location_name:name,code:"U-Z-00"+(i+1)}));
         if(options.method){
           const payload=JSON.parse(options.body);
           window.packageDraft=payload;
           window.visit={...payload,version:1,cycle:1,number:4,steps:payload.steps.map(s=>({...s,areas:areas.filter(a=>s.areas.includes(a.code))}))};
           return ok({number:4});
         }
         const history=url.includes("kind=history");
         window.openTaskAttachment=id=>window.openedFile=id;
         window.printPreventivePackageVisit=id=>window.printedVisit=id;
         const prior={visit:24,source:"Production",title:"Monthly",due:"2026-12-27",closed_at:"2026-12-16T12:17:00Z",
           files:[{id:"87",name:"DecMonthly.pdf"}],steps:[{title:"Check",impact:"safety",minutes:10,log:{at:"2026-12-16T12:00:00Z",minutes:10,name:"Contractor"}}]};
         return ok({revision:"12",today:"2027-01-16",areas,documents:true,people:[],supportsHours:true,PP:window.visit?1:0,history:1,rows:history?[prior]:window.visit?[window.visit]:[]});
       }
       if(url.includes("/planned")){
         if(options.method){
           const p=JSON.parse(options.body);
           if(options.method!=="POST"||p.revision!=="12")throw Error();
           job={...job,...p,version:(job?.version||0)+1,wo:1,assignee:p.person??job?.assignee,assigned_name:"Test",performed_name:"Test",
             finished_at:p.op==="DONE"?"2026-12-24T11:00:00Z":null};
           return ok({wo:1});
         }
         return ok({revision:"12",today:"2026-12-24",open:job&&!job.finished_at?1:0,done:job?.finished_at?1:0,
           overdue:0,estimate:job?.minutes||0,jobs:job&&!!job.finished_at===url.endsWith("history=1")?[job]:[],people:[{id:1,name:"Test"}]});
       }
       if(url.endsWith("/profile")){
         profile.planned=true;
         if(!options.method)return ok(profile);
         const changes=JSON.parse(options.body);
         Object.assign(profile,changes,{version:profile.version+1});
         return ok({code:"U-M-001",version:profile.version});
       }
       const response=await original(url,options);
       const data=await response.json();
       if(data.registry){
         data.registry.profiles=!window.disableProfiles;
         data.registry.systemPP=true;data.systems[0].revision="12";
         data.systems[0].icon="air";
       }
       if(data.assets)data.assets.push({code:"U-M-001",revision:"12",kind:"EQUIPMENT",name:"Compressor DSDX 243",
         maker:"KAESER",model:"DSDX 243",serial_number:"1697",equipment_type:"Αεροσυμπιεστής",
         location_name:"Litho",location_code:"LOC-001",area_name:"Air",area_code:"U-Z-001"});
       return ok(data);
     };
   });
   await click(".um-tools button:last-child");
   await click(".ut-kinds button:nth-child(4)");
   await click(".pm-new");
   await page.type(".pm-dialog [name=title]","System checklist");
   await page.evaluate(()=>{
     document.querySelectorAll(".pm-dialog [name=step]").forEach((input,i)=>input.value="Task "+i);
     document.querySelectorAll(".pm-coverage").forEach((box,i)=>{
       box.querySelector("select").value="safety";
       box.querySelectorAll("input").forEach((x,j)=>x.checked=!i||j>0);
     });
   });
   await click(".pm-dialog [type=submit]");
   await page.waitForSelector(".pm-scope",{timeout:3000});
   assert.deepEqual(await page.evaluate(()=>packageDraft.steps.map(s=>s.areas.length)),[3,2]);
   await click('.pm-scope[data-area="U-Z-001"]');
   assert.equal(await page.$$eval(".pm-line:not([hidden])",els=>els.length),1);
   await click('.pm-switch [data-kind="history"]');
   await page.waitForSelector(".pm-file",{timeout:3000});
   assert.match(await page.$eval(".pm-card",e=>e.textContent),/Production.*PP0022.*Contractor.*DecMonthly.pdf/s);
   assert.equal(await page.$$eval(".pm-card button",els=>els.length),2);
   await click(".pm-file");await click(".pm-print");
   assert.deepEqual(await page.evaluate(()=>[window.openedFile,window.printedVisit]),["87",24]);
   await click(".ut-kinds button:nth-child(3)");
   console.log("PASS System PP create, multi-area coverage, read-only Production visit, PDF and print actions");
   await click(".up-open");
   assert.match(await page.$eval(".up-view",e=>e.innerText),/Linked Equipment · 1/);
   await click(".up-tabs button:nth-child(3)");
   await click(".up-link");
   await page.waitForSelector(".up-view[open] .up-camera:not([hidden])");
   assert.equal(await page.$eval(".up-view[open] .up-name",e=>e.textContent),"Compressor DSDX 243");
   assert.ok(await page.$eval(".up-view[open]",e=>e.scrollWidth<=e.clientWidth));
   await page.setViewport({width:1320,height:940});
   await page.evaluate(()=>document.body.dataset.workspaceTheme="modern");
   if(process.env.UT_SCREEN)await page.screenshot({path:process.env.UT_SCREEN+".profile.png"});
   await click(".up-tabs button:nth-child(3)");
   await click(".wo-new");
   await page.type(".wo-dialog [name=title]","Test <b> text");
   await page.select(".wo-dialog select","1");
   await save();
   await page.waitForSelector(".wo-edit",{timeout:3000});
   assert.equal(await page.$eval(".wo-job b",e=>e.textContent),"Test <b> text");
   await click(".wo-edit");
   await save();
   await click(".wo-done");
   await save();
   await page.waitForSelector(".wo-undo",{timeout:3000});
   await click(".wo-print");
   assert.match(await page.$eval(".wo-paper",e=>e.textContent),/30 min/);
   await page.evaluate(()=>{
     const original=window.open;
     window.open=()=>({document:document.implementation.createHTMLDocument(),print(){
       window.printed=[this.document.title,this.document.body.textContent];
       window.open=original;
     }});
   });
   await click(".wo-dialog footer button:last-child");
   const printed=await page.evaluate(()=>window.printed);
   assert.equal(printed[0],"astir-cmms_U-WO-0001Report");
   assert.match(printed[1],/Test <b> text/);
   await page.keyboard.press("Escape");
   await click(".wo-undo");
   await save();
   await page.waitForSelector(".wo-done",{timeout:3000});
   await page.setViewport({width:375,height:760});
   await page.evaluate(()=>document.body.dataset.workspaceTheme="dark");
   assert.ok(await page.$eval(".up-view[open]",e=>e.scrollWidth<=e.clientWidth));
   await page.setViewport({width:1320,height:940});
   await page.evaluate(()=>document.body.dataset.workspaceTheme="modern");
   console.log("PASS planned tasks, edit, Done, WO, Undo, mobile and literal text");
   await click(".up-tabs button:nth-child(2)");
   await click(".up-technical");
   await page.select(".up-editor select","ACTIVE");
   await page.type(".up-editor textarea","Test <b> text");
   await save();
   assert.match(await page.$eval(".up-fields",e=>e.textContent),/Test <b> text/);
   await click(".up-camera");
   await page.evaluate(async()=>{
     const input=document.querySelector(".up-editor input");
     const transfer=new DataTransfer();
     const canvas=document.createElement("canvas");
     const blob=await new Promise(r=>canvas.toBlob(r));
     transfer.items.add(new File([blob],"sample.png",{type:"image/png"}));
     input.files=transfer.files;
     input.dispatchEvent(new Event("change"));
   });
   await page.waitForSelector(".up-preview:not([hidden])",{timeout:2500});
   await save();
   await click(".up-footer button:last-child");
   await tab(2);
   await click(".up-open");
   await page.waitForSelector(".up-art img",{timeout:2500});
   await click(".up-tabs button:nth-child(2)");
   assert.match(await page.$eval(".up-fields",e=>e.textContent),/Σε λειτουργία/);
   await click(".up-bar button");
   assert.equal(await page.$eval(".um-dialog [name=serial]",e=>e.value),"1697");
   await page.keyboard.press("Escape");
   await page.evaluate(()=>window.disableProfiles=true);
   await click(".um-tools button:last-child");
   await click(".up-open");
   await click(".up-tabs button:nth-child(2)");
   assert.equal(await page.$(".up-technical"),null);
   assert.equal(await page.$$(".up-tabs button").then(nodes=>nodes.length),2);
   assert.equal(await page.$eval(".up-camera",e=>e.hidden),true);
   assert.match(await page.$eval(".up-fields",e=>e.textContent),/KAESER/);
   await page.keyboard.press("Escape");
   console.log("PASS 6.1 area, linked machine, technical details, thumbnail, reopen and Edit");
   await page.addStyleTag({path:path.resolve(__dirname,"../../../frontend/css/utilityLocations.css")});
   await page.addScriptTag({path:path.resolve(__dirname,"../../../frontend/js/features/utilityLocations.js")});
   await click(".ut-back");
   await page.evaluate(()=>{
     window.disableProfiles=false;
     const original=window.fetch;
     window.inventoryReads=0;
     window.fetch=async(url,options)=>{
       if(options.method && options.method!=="DELETE")throw Error("Unexpected write");
       const response=await original(url,options);
       const data=await response.json();
       if(data.registry){
         const {locations,systems}=data.registry;
         locations.push({code:"LOC-002",name:"Γραφεία"});
         for(const s of Object.values(systems))s.links={};
         systems[demo[0].code].links["LOC-001"]={equipment:1,areas:1};
         systems[demo[1].code].links["LOC-001"]={equipment:0,areas:0};
       }
       if(data.assets){
         window.inventoryReads++;
         data.assets.push({...data.assets[1],name:"Archived",archived_at:"2026-01-01"},
           {...data.assets[1],name:"Other site",location_code:"LOC-002"});
       }
       return {ok:true,json:async()=>data};
     };
   });
   await click(".ut-overview .ut-tools button");
   assert.equal(await page.evaluate(()=>window.inventoryReads),0);
   await click(".ul-locations");
   await page.waitForSelector(".ul-item",{timeout:2000});
   assert.equal(await page.evaluate(()=>window.inventoryReads),1);
   assert.equal((await page.$$(".ul-line")).length,2);
   assert.equal((await page.$$(".ul-item")).length,2);
   assert.doesNotMatch(await page.$eval(".ul-page",e=>e.textContent),/Archived|Other site/);
   await click(".ul-pane .ut-kinds button:nth-child(3)");
   assert.equal((await page.$$(".ul-item")).length,1);
   await click(".ul-item");
   assert.ok(await page.$eval(".up-bar button",e=>e.hidden));
   await page.waitForSelector(".up-art img",{timeout:2000});
   await click(".up-tabs button:nth-child(2)");
   assert.equal(await page.$(".up-technical"),null);
   await click(".up-tabs button:nth-last-child(2)");
   await page.waitForSelector(".wo-list",{timeout:2000});
   assert.equal(await page.$(".wo-new,.wo-edit,.wo-done,.wo-undo"),null);
   await page.keyboard.press("Escape");
   await click(".ul-go");
   await click(".ut-back");
   await page.type(".ul-search","γραφεια");
   assert.equal((await page.$$(".ul-location")).length,1);
   await click(".ul-location");
   assert.match(await page.$eval(".ul-content",e=>e.textContent),/δεν έχει/);
   await click(".ul-reload");
   assert.equal(await page.$eval(".ul-hero h3",e=>e.textContent),"Γραφεία");
   await page.setViewport({width:375,height:720});
   await page.evaluate(()=>document.body.dataset.workspaceTheme="classic");
   assert.ok(await page.$eval("#utility-panel",e=>e.scrollWidth<=e.clientWidth));
   await click(".ul-matrix");
   await click(".ul-page .um-yes");
   assert.ok(await page.$(".ut-detail .um-locked"));
   await click(".ut-back");
   assert.ok(await page.$(".ul-page .um-scroll"));
   await click(".ul-systems");
   console.log("PASS Locations, approved pairs, active filtering, read-only profiles, search, empty location, Matrix and return");
   await page.evaluate(()=>window.astirUtilities.logout());
   assert.equal(await page.$("#utilities-open"),null);
   assert.deepEqual(errors,[]);
   console.log("PASS browser preview, Greek search, reload, Dark mobile layout, Admin gating, empty state and logout");
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
