// Browser regression for the real tab controls and app.js tab listener.
// All requests are intercepted. No server, credentials or live data required.
const puppeteer = require("puppeteer-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "../frontend", file), "utf8");
const html = read("index_v2.html").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"");
const app = read("app.js");
const start = app.indexOf('document.querySelectorAll(".main-tab").forEach(tab =>');
const listener = app.slice(start,app.indexOf("/*",app.indexOf("\n});",start)+4));
assert.ok(start>0 && listener.includes("workspaceRefresh.screen"));
(async()=>{
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,
   args:["--disable-background-networking","--disable-sync","--no-first-run"]});
 try {
  const page=await browser.newPage();
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  page.setDefaultTimeout(4000);
  await page.setRequestInterception(true);
  page.on("request",r=>{
    const url=new URL(r.url());
    if(url.origin==="https://preview.invalid"){
      if(url.pathname==="/")return r.respond({contentType:"text/html; charset=utf-8",body:html});
      if(/^\/(css\/)?[\w.-]+\.css$/.test(url.pathname))return r.respond({contentType:"text/css",body:read(url.pathname.slice(1))});
    }
    return r.abort();
  });
  await page.setViewport({width:1550,height:910,deviceScaleFactor:0.6});
  await page.goto("https://preview.invalid/");
  await page.evaluate(()=>{
    window.getEl=id=>document.getElementById(id);
    window.workspaceRefresh={screen(){},session(){return null},snapshot:async()=>{}};
    window.loadBreakdowns=window.loadReports=window.loadHistory=window.loadAssets=()=>{};
    window.originalTabs=[...document.querySelectorAll(".main-tab")];
    window.signIn=role=>{
      document.body.classList.toggle("cmms-authenticated",!!role);
      document.body.dataset.role=window.currentUserRole=role;
      for(const b of originalTabs)b.style.display=(role==="manager"?b.dataset.tab!=="management":
        role==="shift_foreman"?b.dataset.tab!=="reporting":b.dataset.tab==="reporting")?"none":"";
    };
    document.querySelectorAll('[id^="login"]').forEach(el=>el.style.display="none");
    window.addUtilities=()=>{
      const u=document.createElement("button");
      u.id="utilities-open";u.textContent="⚡ Utilities";
      u.onclick=()=>window.opened=true;
      document.querySelector(".main-tabs").append(u);
    };
  });
  await page.addScriptTag({content:listener});
  await page.addScriptTag({content:read("js/workspaceNavigation.js")});
  const visible=s=>page.$eval(s,e=>!!e.getClientRects().length);
  assert.equal(await visible(".main-tabs"),false);
  await page.evaluate(()=>{signIn("admin");addUtilities();});
  const click=s=>page.$eval(s,b=>b.click());
  const tab=k=>'.main-tab[data-tab="'+k+'"]';
  for(const mode of ["modern","classic"]){
   await page.evaluate(mode=>{
     document.body.dataset.workspaceTheme=mode;
     document.querySelector("#incidentTheme").disabled=mode!=="modern";
     const b=getEl("maintenanceReportsBadge");b.style.display="inline-flex";b.textContent="12";
   },mode);
   if(mode==="modern")await page.waitForFunction(()=>getEl("incidentTheme").sheet!==null);
   for(const k of ["management","dashboard","assets","breakdowns","maintenance-reports","technicians","reports","library","docs","tasks"]){
    assert.ok(await visible(tab(k)),k);
    await click(tab(k));
    assert.ok(await visible("#tab-"+k),k);
    assert.equal(await page.$eval(".main-tab.active",b=>b.dataset.tab),k);
    assert.equal(await page.$eval(".wn-trail strong",b=>b.textContent),await page.$eval(tab(k),b=>b.getAttribute("aria-label")));
   }
   assert.ok(await visible("#maintenanceReportsBadge"));
   assert.ok(await visible("#wn-assets #utilities-open"));
   await click("#utilities-open");
   assert.ok(await page.evaluate(()=>window.opened));
   assert.ok(!await visible("#reportingTabBtn"));
   await click(".wn-group");
   assert.ok(!await visible(tab("dashboard")));
   await click(".wn-group");
   await click(".wn-rail");
   assert.ok(await visible("#maintenanceReportsBadge"));
   assert.ok(await visible("#utilities-open svg"));
   await click(".wn-rail");
   await click(".wn-restore");
   assert.ok(await page.evaluate(()=>originalTabs.every((b,i)=>b===document.querySelectorAll(".main-tab")[i])));
   assert.equal(await page.$eval(tab("assets"),b=>b.textContent.trim()),"Assets");
   await click(".wn-restore");
   assert.equal(await page.$eval(tab("assets"),b=>b.textContent.trim()),"Production");
  }
  await page.evaluate(()=>getEl("utilities-open").remove());
  await page.evaluate(()=>addUtilities());
  assert.equal((await page.$$("#wn-assets #utilities-open")).length,1);
  await click(".wn-rail");
  await page.evaluate(()=>{getEl("utilities-open").remove();signIn("")});
  for(const role of ["manager","shift_foreman","technician","planner","admin"]){
   await page.evaluate(r=>signIn(r),role);
   assert.equal(await page.$$eval("#wn-drawer",els=>els.length),["manager","shift_foreman"].includes(role)?0:1);
   assert.equal(await page.$$eval(".wn-mini",els=>els.length),role==="admin"?1:0);
   assert.equal((await page.$$("#utilities-open")).length,0);
  }
  await page.setViewport({width:390,height:844});
  await page.waitForSelector(".wn-mobile",{visible:true});
  await page.waitForSelector("#wn-drawer",{hidden:true});
  await click(".wn-mobile");
  await page.click(tab("dashboard"));
  assert.ok(!await visible("#wn-drawer"));
  assert.ok(await visible("#tab-dashboard"));
  assert.deepEqual(errors,[]);
  console.log("PASS Navigation 7.7 · tabs, themes, roles, dynamic Utilities, badges, previous menu, compact preference, mobile");
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
