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
     const login=role=>{
       window.currentUserRole=document.body.dataset.role=role;
       localStorage.setItem("cmmsRole",role);
       localStorage.setItem("cmmsTechnicianId","42");
       window.astirUtilities.login({role,technician_id:42,utilitiesToken:"mock"});
     };
     login("technician");
     if(document.querySelector("#utilities-open"))throw Error("Non-admin entry");
     login("admin");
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
   await page.evaluate(()=>window.astirUtilities.logout());
   assert.equal(await page.$("#utilities-open"),null);
   assert.deepEqual(errors,[]);
   console.log("PASS browser preview, Greek search, reload, Dark mobile layout, Admin gating, empty state and logout");
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
