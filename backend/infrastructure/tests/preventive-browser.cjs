// Optional integration test. Only loopback and the pgadmin.cjs in-memory registry.
const assert=require("node:assert/strict");
const express=require("express");
const {once}=require("node:events");
const path=require("node:path");
const puppeteer=require("puppeteer-core");
module.exports=async({db,asRole,system,child,zone,revision,areaRevision})=>{
 const {mountUtilities}=await import("../utilities.js");
 const app=express();
 app.use(express.json());
 const conn="postgres://astir_utilities_reader:mock@example.invalid/astircmms";
 const api=mountUtilities(app,{async query(q){
   return q.text.includes("id::int AS id")?{rows:[{id:7,name:"Local technician"}]}:{rowCount:1};
 }},{UTILITIES_ENABLED:"true",UTILITIES_DATABASE_URL:conn,UTILITIES_WRITER_DATABASE_URL:conn.replace("_reader","_writer"),
   UTILITIES_SYSTEM_WRITES:"true",UTILITIES_MAPPING_ENABLED:"true",UTILITIES_INVENTORY_ENABLED:"true",
   UTILITIES_PROFILES_ENABLED:"true",UTILITIES_PLANNED_ENABLED:"true",UTILITIES_PREVENTIVE_ENABLED:"true"},
   async config=>({on(){},async query(sql,args){await asRole(config.user);return db.query(sql,args)}}));
 app.get("/",(_,res)=>res.send('<body class="cmms-authenticated" data-role="admin" data-workspace-theme="modern"><div class="main-tabs"></div><div id="utility-panel"></div></body>'));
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
   for(const name of ["utilities","utilityProfile","utilityPlanned","utilityPreventive"]){
     await page.addStyleTag({path:path.join(root,"css",name+".css")});
     await page.addScriptTag({path:path.join(root,"js/features",name+".js")});
   }
   await page.evaluate(({token,system,child,zone,revision,areaRevision})=>{
     window.API=location.origin;
     window.currentUserRole="admin";
     localStorage.cmmsRole="admin";localStorage.cmmsTechnicianId="42";
     window.createUtilitiesPanel=(...args)=>{window.profileClient=args[4]};
     window.astirUtilities.login({technician_id:42,role:"admin",utilitiesToken:token});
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
   },{token:api.issue(42).utilitiesToken,system,child,zone,revision,areaRevision});
   const wait=s=>page.waitForSelector(s,{timeout:4000});
   const click=async s=>{
     try{await wait(s);await page.click(s)}
     catch(e){throw new Error(s+" "+e.message+" "+errors.join(",")+" "+await page.evaluate(()=>document.body.innerText.slice(-250)))}
   };
   const open=async()=>{
     await page.waitForFunction(()=>[...document.querySelectorAll(".up-tabs button")].some(b=>b.textContent==="Preventive"),{timeout:4000});
     await click(".up-tabs button:last-child");await wait(".pm-work");
   };
   const submit=async()=>{
     await click(".pm-dialog [type=submit]");
     await page.waitForSelector(".pm-dialog",{hidden:true,timeout:4000});
     await wait(".pm-message");
   };
   const finish=async()=>{
     await click(".pm-done");await page.select(".pm-dialog select","7");await submit();
   };
   await open();
   await click(".pm-new");
   await page.type("[name=title]","Quarterly <air>");
   await click(".pm-add");
   await page.evaluate(()=>document.querySelectorAll("[name=step]").forEach((el,i)=>el.value="Check "+i));
   await submit();
   assert.equal(await page.$eval(".pm-title",e=>e.textContent),"Quarterly <air>");
   assert.equal(await page.$eval(".pm-close",e=>e.disabled),true);
   await finish();await click(".pm-undo");await submit();
   for(let i=0;i<3;i++)await finish();
   await click(".pm-close:not([disabled])");await submit();
   assert.equal(await page.$eval(".pm-title",e=>e.textContent),"Quarterly <air>");
   await page.evaluate(()=>{
     window.open=()=>({document:document.implementation.createHTMLDocument(),print(){window.printed=this.document.body.textContent}});
   });
   await click(".pm-print");
   assert.match(await page.evaluate(()=>window.printed),/Local technician/);
   await click(".up-footer button:last-child");
   await page.waitForSelector(".up-view",{hidden:true});
   await page.setViewport({width:375,height:760});
   await page.evaluate(()=>{document.body.dataset.workspaceTheme="classic";window.showProfile(true)});
   await open();
   await click('[data-kind="PM"]');await wait('[data-kind="PM"][aria-pressed=true]');await click(".pm-new");
   await page.type("[name=title]","Network log");await submit();
   assert.ok(await page.$eval(".up-view",e=>e.scrollWidth<=e.clientWidth));
   await finish();
   await click(".up-footer button:last-child");
   await page.waitForSelector(".up-view",{hidden:true});
   await page.evaluate(()=>window.showProfile(true,true));
   await open();await click('[data-kind="history"]');await wait(".pm-print");
   assert.equal(await page.$eval(".pm-title",e=>e.textContent),"Network log");
   await click('[data-kind="PM"]');await wait(".pm-line");
   assert.equal(await page.$(".pm-new,.pm-done,.pm-undo"),null);
   assert.deepEqual(errors,[]);
   console.log("PASS Chrome → Express → in-memory registry, PP create/undo/close/print, PM auto-close, read-only reopen, mobile");
 }finally{if(browser)await browser.close();server.close()}
};
