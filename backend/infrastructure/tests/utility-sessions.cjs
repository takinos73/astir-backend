// No Render connection. Exercise the pgAdmin scripts, real Express middleware
// and an optional localhost browser against the same disposable database.
const {PGlite}=require("@electric-sql/pglite");
const assert=require("node:assert/strict");
const express=require("express");
const {once}=require("node:events");
const path=require("node:path");
async function run(){
 const db=new PGlite();
 const {mountUtilities,systemsSQL}=await import("../utilities.js");
 const {mappingSQL}=await import("../mapping.js");
 const read=name=>require("node:fs").readFileSync(path.join(__dirname,"../pgadmin",name),"utf8")
   .replaceAll("'astircmms'","current_database()");
 await db.exec(`CREATE ROLE astircmms_user;
   CREATE ROLE astir_cmms_prod LOGIN;
   GRANT astircmms_user TO astir_cmms_prod;
   DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO astircmms_user',current_database()); END $$;
   CREATE TABLE public.technicians(id int PRIMARY KEY,role text,active boolean,is_user boolean,name text);
   INSERT INTO public.technicians VALUES (1,'admin',true,true,'Admin'),(2,'supervisor',true,true,'Supervisor'),
     (3,'technician',true,true,'Tech'),(4,' Planner ',true,true,'Planner'),(5,'planner',false,true,'Inactive');
   GRANT SELECT ON public.technicians TO astircmms_user;
   SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user;`);
 await db.exec(read("102_utilities_sessions.up.sql"));
 assert.equal((await db.query(read("103_utilities_sessions.verify.sql"))).rows[0].flag,"OK");
 const url="postgres://astir_utilities_reader:mock@example.invalid/astircmms";
 const env={UTILITIES_DATABASE_URL:url,UTILITIES_WRITER_DATABASE_URL:url.replace("_reader","_writer"),
  ...Object.fromEntries(["ENABLED","SYSTEM_WRITES","MAPPING_ENABLED","INVENTORY_ENABLED","PROFILES_ENABLED",
    "PLANNED_ENABLED","PREVENTIVE_ENABLED","BREAKDOWNS_ENABLED","UNIFIED_TASKS","TEAM_READ","PLANNER_TASK_WRITES",
    "TECHNICIAN_DONE","PERSISTENT_SESSIONS"].map(k=>["UTILITIES_"+k,"true"]))};
 const identity={async query({text,values}){
   const result=await db.query(text,values);
   return {...result,rowCount:result.affectedRows||result.rows.length};
 }};
 let saved;
 const build=()=>{
   const app=express();
   app.use(express.json());
   const service=mountUtilities(app,identity,env,async()=>({on(){},async query(sql,args){
     if(sql.includes("infrastructure.save_")){
       saved=args[2];
       return {rows:[{wo:1,number:1}]};
     }
     if(sql===systemsSQL)return {rows:[]};
     if(sql===mappingSQL)return {rows:[{systems:{}}]};
     return {rows:[{completed:0}]};
   }}));
   app.post("/login/:role",async(req,res)=>{
     const role=req.params.role,id={admin:1,planner:2,technician:3}[role];
     res.json({role,technician_id:id,...await service.issue(id,role,req,res)});
   });
   app.get("/",(_,res)=>res.send('<body data-role="admin"><div class="main-tabs"></div><script>window.API=location.origin;window.currentUserRole="admin"</script><script src="/utilities.js"></script>'));
   app.get("/utilities.js",(_,res)=>res.sendFile(path.resolve(__dirname,"../../../frontend/js/features/utilities.js")));
   return app;
 };
 let app=build();
 const server=require("node:http").createServer((req,res)=>app(req,res)).listen(0,"127.0.0.1");
 await once(server,"listening");
 const base="http://127.0.0.1:"+server.address().port;
 try{
  for(const role of ["admin","planner","technician"]){
   const response=await fetch(base+"/login/"+role,{method:"POST"});
   const data=await response.json();
   assert.equal(data.utilitiesPersistent,true);
   const set=response.headers.get("set-cookie");
   assert.match(set,/HttpOnly; Secure; SameSite=Strict/);
   const cookie=set.split(";")[0];
   assert.ok(!JSON.stringify(data).includes(cookie.split("=")[1]));
   const call=(route="workspace",method="GET",value=cookie)=>fetch(base+"/api/utilities/"+route,
    {method,headers:{cookie:value,authorization:"Bearer "+data.utilitiesToken}});
   await db.exec("UPDATE cmms_auth.utilities_sessions SET refreshed_at=now()-interval '2 days'");
   app=build();
   assert.equal((await call("workspace","GET","")).status,401);
   const ok=await call();
   assert.equal(ok.status,200);
   assert.match(ok.headers.get("set-cookie"),/Max-Age=31536000/);
   assert.equal((await call("systems")).status,["admin","planner"].includes(role)?200:403);
   const asset="systems/U-SYS-001/assets/U-M-001/";
   const send=(kind,body)=>fetch(base+"/api/utilities/"+asset+kind,{method:"POST",
     headers:{cookie,authorization:"Bearer "+data.utilitiesToken,"Content-Type":"application/json"},
     body:JSON.stringify({id:require("node:crypto").randomUUID(),revision:"14",version:1,person:4,...body})});
   if(role!=="technician"){
     const {people}=await (await call(asset+"planned")).json();
     assert.deepEqual(people.map(t=>t.id),role==="admin"?[4,2,3]:[2,3]);
   }
   const assign={op:"ASSIGN",index:-1};
   assert.equal((await send("preventive",assign)).status,role==="admin"?200:role==="planner"?400:403);
   if(role==="admin"){
     assert.equal(saved.name,"Planner");
     assert.equal((await send("preventive",{...assign,person:5})).status,400);
     assert.equal((await send("breakdowns",{op:"ASSIGN",title:"Repair"})).status,200);
     assert.equal(saved.name,"Planner");
     assert.equal((await send("planned",{op:"EDIT",title:"Check",notes:"",minutes:10,due:"2027-01-01"})).status,200);
     assert.equal(saved.name,"Planner");
   }else if(role==="planner"){
     assert.equal((await send("planned",{op:"DONE",person:2,actual:10,comment:""})).status,200);
     assert.equal(saved.name,"Supervisor");
   }
   if(role==="technician"){
     await db.exec("RESET SESSION AUTHORIZATION; UPDATE public.technicians SET active=false WHERE id=3; SET SESSION AUTHORIZATION astir_cmms_prod; SET ROLE astircmms_user");
   }else assert.equal((await call("session","DELETE")).status,204);
   assert.equal((await call()).status,401);
  }
  console.log("PASS 102/103, server restart, role restrictions, cookie renewal, logout and account deactivation");
  if(process.env.UT_SESSION_BROWSER==="1"){
   const fs=require("node:fs");
   const userDataDir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"astir-session-test-"));
   const launch=()=>require("puppeteer-core").launch({executablePath:process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe",
     userDataDir,headless:true,args:["--disable-sync","--disable-background-networking"]});
   let browser=await launch();
   try{
    let page=await browser.newPage();
    await page.goto(base);
    await page.evaluate(async()=>{
      localStorage.cmmsRole="admin";localStorage.cmmsTechnicianId="1";
      window.astirUtilities.login(await (await fetch("/login/admin",{method:"POST"})).json());
    });
    await page.waitForSelector("#utilities-open",{timeout:3000});
    assert.ok((await page.cookies()).some(c=>c.name==="__Host-astir-ut"&&c.httpOnly&&c.expires>Date.now()/1000));
    await browser.close();
    app=build();
    browser=await launch();
    page=await browser.newPage();
    await page.goto(base);
    await page.waitForSelector("#utilities-open",{timeout:3000});
    const status=()=>page.evaluate(async()=>{const {token}=JSON.parse(localStorage["astir.utilities.browser"]);
      return (await fetch("/api/utilities/systems",{headers:{authorization:"Bearer "+token}})).status});
    assert.equal(await status(),200);
    const logout=page.waitForResponse(r=>r.url().endsWith("/session"),{timeout:3000});
    await page.evaluate(()=>window.astirUtilities.logout());
    assert.equal((await logout).status(),204);
    await page.reload();
    assert.equal(await page.$("#utilities-open"),null);
    console.log("PASS full Chrome restart with same profile, new Express instance, logout and reload");
   }finally{
    await browser.close();
    const resolved=fs.realpathSync(userDataDir);
    if(path.dirname(resolved)===fs.realpathSync(require("node:os").tmpdir()) &&
       path.basename(resolved)===path.basename(userDataDir) && path.basename(resolved).startsWith("astir-session-test-"))
      fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5});
   }
  }
 }finally{server.close();await db.close()}
}
run().catch(e=>{console.error(e.message,e.stack?.slice(0,350));process.exitCode=1});
