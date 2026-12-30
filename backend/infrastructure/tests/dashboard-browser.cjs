// Standalone preview checks. No application server or remote requests.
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
     window.preview=mountUnifiedDashboard(()=>true,async()=>{
       window.calls++;
       if(window.fail)throw Error();
       return {targets:[{name:"Gas",system:"Gas",code:"U-SYS-004",jobs:[
         {kind:"PP",title:"Audit",pending:6,safety:true,due:day(5)}]}]};
     });
   });
   const toggle=".dashboard-brief-actions button:last-child";
   assert.equal(await page.evaluate(()=>calls),0);
   await page.click(toggle);
   await page.waitForSelector(".ud-why",{visible:true});
   const titles=()=>page.$$eval(".ud-cards strong",nodes=>nodes.map(n=>n.textContent));
   assert.deepEqual((await titles()).slice(0,2),["Score 58","Score 29"]);
   assert.equal((await titles()).length,12);
   assert.equal(await page.$eval(".ud-levels .stable b",n=>n.textContent),"12");
   await page.click(".ud-levels .watch");
   assert.deepEqual(await titles(),["Score 29"]);
   await page.click(".ud-why");
   assert.match(await page.$eval(".ud-detail",n=>n.textContent),/6 βήματα/);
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
   await page.click(toggle);
   assert.equal(await page.$eval(".ud",n=>n.hidden),true);
   await page.evaluate(()=>preview.dispose());
   assert.equal(await page.$(".ud"),null);
   assert.deepEqual(errors,[]);
   console.log("PASS dashboard opt-in, PP grouping, safety, counts, filters, explanation, failure, fallback and disposal");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
