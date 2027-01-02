// Standalone dashboard checks. No application server or remote requests.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const read=file=>fs.readFileSync(path.join(__dirname,"../../../frontend",file),"utf8");
(async()=>{
 const browser=await require("puppeteer-core").launch({headless:true,
   executablePath:process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe"});
 try{
   const page=await browser.newPage(),errors=[];
   page.on("pageerror",e=>errors.push(e.message));
   page.setDefaultTimeout(3000);
   await page.setOfflineMode(true);
   const html=read("index_v2.html");
   await page.setContent('<body class="cmms-authenticated" data-workspace-theme="modern" data-role="admin">'+
     html.slice(html.indexOf('<div id="tab-dashboard"'),html.indexOf('<div id="addPreventiveOverlay"')));
   for(const file of ["style.css","css/dashboard.css","css/modern-ui.css","css/unifiedDashboard.css"])
     await page.addStyleTag({content:read(file)});
   for(const file of ["js/core/utils.js","js/features/assetDashboard.js","js/features/unifiedDashboard.js"])
     await page.addScriptTag({content:read(file)});
   await page.addScriptTag({content:read("app.js").match(/function getExecutionType\(h\)[\s\S]*?\n\}/)[0]});
   await page.evaluate(()=>{
     const now=Date.parse(new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Athens"}).format(new Date()));
     const day=n=>new Date(now+n*86400000).toISOString().slice(0,10);
     window.state={assetsData:Array.from({length:13},(_,i)=>({id:i,model:"PMC"+i,line:"L1",serial_number:String(i)})),
       tasksData:Array.from({length:6},(_,i)=>({asset_id:1,preventive_package_visit_id:7,
         preventive_package_title:"Visit",preventive_package_cycle_due_date:day(-1),due_date:day(-1),
         status:"Planned",impact:"safety",id:i,machine_name:"PMC1",serial_number:"1",line_code:"L1"})),
       executionsData:[]};
     window.calls=0;
     window.openAssetViewBySerial=(...args)=>window.opened=args;
     window.preview=mountUnifiedDashboard(()=>true,async()=>{
       window.calls++;
       if(window.fail)throw Error();
       return {targets:[{name:"Gas",system:"Gas",code:"U-SYS-004",system_code:"U-SYS-004",kind:"SYSTEM",jobs:[
         {kind:"PP",title:window.jobTitle||"Audit",pending:6,safety:true,due:day(5)}]}]};
     },{openUtility:t=>window.opened=t.code});
   });
   await page.waitForSelector(".ud-why",{visible:true});
   assert.equal(await page.evaluate(()=>calls),1);
   assert.doesNotMatch(await page.$eval(".dashboard-header",n=>n.innerText),/Preview|Asset Overview/i);
   assert.equal(await page.$eval(".critical article small,article.critical small",n=>n.textContent),"L1 · 1");
   assert.match(await page.$eval("article.watch small",n=>n.textContent),/U-SYS-004/);
   const titles=()=>page.$$eval(".ud-cards strong",nodes=>nodes.map(n=>n.textContent));
   assert.deepEqual((await titles()).slice(0,2),["Score 58","Score 29"]);
   assert.match(await page.$eval(".critical .ud-safety",n=>n.textContent),/Safety: 1 overdue/);
   assert.match(await page.$eval(".watch .ud-indicators",n=>n.textContent),/Safety: 1 due soon.*Manual load \(30d\): 0.*Last breakdown: —/);
   assert.equal(await page.$(".stable .ud-quality"),null);
   assert.equal((await titles()).length,12);
   await page.click(".ud-cards .critical .ud-target");
   assert.deepEqual(await page.evaluate(()=>opened),["1","overview"]);
   await page.click(".ud-cards .watch .ud-target");
   assert.equal(await page.evaluate(()=>opened),"U-SYS-004");
   assert.equal(await page.$eval(".ud-risk",n=>getComputedStyle(n,"::before").width),"12px");
   assert.equal(await page.$eval(".ud-levels .stable b",n=>n.textContent),"12");
   // A refresh must replace searchable job text even when the target ID is unchanged.
   const search='.ud input[type="search"]';
   await page.type(search,"AUDIT");
   assert.deepEqual(await titles(),["Score 29"]);
   await page.evaluate(()=>{window.jobTitle="Inspection";renderAssetDashboard()});
   await page.waitForFunction(()=>!document.querySelector(".ud-cards article"));
   await page.$eval(search,n=>{n.value="inspection";n.dispatchEvent(new Event("input"))});
   assert.deepEqual(await titles(),["Score 29"]);
   await page.$eval(search,n=>{n.value="";n.dispatchEvent(new Event("input"))});
   assert.equal((await titles()).length,12);
   await page.click(".ud-levels .watch");
   assert.deepEqual(await titles(),["Score 29"]);
   await page.click(".ud-why");
   const explanation=await page.$eval(".ud-detail",n=>n.textContent);
   assert.match(explanation,/Score 29/);
   assert.doesNotMatch(explanation,/6 βήματα|Εκκρεμότητες|Task #/);
   const pdf=Buffer.from(await page.pdf({format:"A4"}));
   assert.equal(pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length,1);
   await page.keyboard.press("Escape");
   await page.evaluate(()=>document.body.dataset.workspaceTheme="classic");
   await page.setViewport({width:390,height:844});
   assert.equal(await page.$eval(".ud-why",b=>getComputedStyle(b).borderWidth),"0px");
   await page.click(".ud-tools button:nth-child(3)");
   assert.deepEqual(await titles(),["Score 29"]);
   await page.evaluate(()=>{window.fail=true;renderAssetDashboard()});
   await page.waitForFunction(()=>document.querySelector(".ud p").textContent.includes("Μόνο Production"));
   assert.equal((await titles()).length,0);
   await page.click(".ud-tools button:first-child");
   assert.equal((await titles()).length,12);
   await page.evaluate(()=>preview.dispose());
   assert.equal(await page.$(".ud"),null);
   for(const name of ["utilities","utilityProfile","utilityMapping"])
     await page.addScriptTag({content:read("js/features/"+name+".js")});
   for(const role of ["technician","planner","admin"]){
     await page.evaluate(role=>{
       document.body.dataset.role=role;
       const row={code:"U-SYS-001",name:"Air",equipment_count:1,area_count:0,location_count:1};
       const item={code:"U-M-001",kind:"EQUIPMENT",name:"Compressor",system_code:row.code,system:row.name,location_name:"Station",
         repairs:1,minutes:58,latest:new Date(Date.now()-50*86400000),
         jobs:[{title:"Check",kind:"Planned",pending:1,due:new Date()},
           {title:"Inspect",kind:"PP",quality:true,pending:3,due:new Date(Date.now()-86400000)}]};
       const registry={inventory:true,systems:{[row.code]:{links:{}}},locations:[]};
       window.preview=mountUnifiedDashboard(()=>true,async()=>({targets:[item]}),{role,openUtility:target=>{
         if(role==="technician")throw Error("unexpected inventory access");
         window.panel=createUtilitiesPanel(async()=>({systems:[row],canManageSystems:role==="admin",registry}),
           async()=>[item],()=>{},()=>{},null,target);
       }});
     },role);
     const equipment=".ud-cards article:has(.Utilities)";
     await page.waitForSelector(equipment);
     assert.match(await page.$eval(equipment,n=>n.textContent),/58 min.*Quality: 1 overdue.*Manual load \(30d\): 1.*Last breakdown: 50 days ago/);
     await page.click(equipment+" .ud-target");
     if(role==="technician"){
       assert.match(await page.$eval(".ud-detail[open]",n=>n.textContent),/Check/);
     }else{
       await page.waitForSelector(".up-view[open]");
       assert.equal(await page.$eval(".up-name",n=>n.textContent),"Compressor");
       assert.equal(await page.$eval(".up-bar button",n=>n.hidden),role==="planner");
       await page.evaluate(()=>{document.querySelector(".up-view").close();panel.close()});
       await page.waitForSelector("#utility-panel",{hidden:true});
     }
     await page.evaluate(()=>preview.dispose());
   }
   assert.deepEqual(errors,[]);
   console.log("PASS direct dashboard, card labels, PP grouping, safety, filters, explanation, Production fallback and disposal");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
