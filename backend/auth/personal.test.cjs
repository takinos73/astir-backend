// Local only. No application DB module, external host or credentials.
const assert=require("node:assert/strict");
const express=require("express"),{PGlite}=require("@electric-sql/pglite");
const {readFileSync}=require("node:fs"),{join}=require("node:path");
const fixture=file=>readFileSync(join(__dirname,file),"utf8");
const {randomBytes}=require("node:crypto");
const secret=()=>randomBytes(24).toString("base64url");
(async()=>{
  const {mountPersonal}=await import("./personal.js");
  const {utilitySessions}=await import("../infrastructure/utilitySessions.js");
  const db=new PGlite();
  const client={query:(sql,args)=>typeof sql==="string"?db.query(sql,args):db.query(sql.text,sql.values),release(){}};
  const pool={...client,connect:async()=>client};
  const app=express();app.use(express.json());
  const noEnv=express.Router();
  mountPersonal(noEnv,pool,null,{});
  noEnv.post("/auth/login-v2",(_,res)=>res.sendStatus(204));
  app.use("/disabled",noEnv);
  const env={CMMS_RECOVERY_ADMIN_ID:"8",CMMS_ADMIN_RECOVERY_KEY:secret()};
  const sessions=utilitySessions(pool);
  let simulateFailure=false;
  mountPersonal(app,pool,{async issue(id,role,req,res,tx){
    if(simulateFailure)await tx.query("SELECT 1/0");
    await sessions.start(req,res,id,role,secret(),tx);
    return {utilitiesPersistent:true};
  },revokeUser(){}},env);
  app.post("/auth/login-v2",(_,res)=>res.sendStatus(204));
  const server=app.listen(0,"127.0.0.1");
  try{
    await require("node:events").once(server,"listening");
    const base="http://127.0.0.1:"+server.address().port+"/auth/";
    const post=async(path,id,password,extra={})=>fetch(base+path,{method:"POST",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({technician_id:id,password,...extra})});
    const login=(id,p,recovery=false)=>post("login-v2",id,p,{recovery});
    const disabled=()=>fetch(base.replace("/auth/","/disabled/auth/")+"login-v2",{method:"POST",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({technician_id:8,password:"admin-demo"})});
    const issue=async(id,p)=>{const r=await post("personal/issue",id,p);assert.equal(r.status,200);return (await r.json()).token};
    const activate=(id,token,p)=>post("personal/activate",id,p,{token});
    assert.equal((await login(8,"legacy")).status,204);
    await db.exec(`CREATE SCHEMA cmms_auth;
      CREATE TABLE cmms_auth.utilities_sessions(selector text,secret_hash text,technician_id int,login_role text,refreshed_at timestamptz DEFAULT now());
      CREATE TABLE public.technicians(id int PRIMARY KEY,name text,role text,active boolean DEFAULT true,is_user boolean DEFAULT true);
      INSERT INTO public.technicians(id,name,role) VALUES(8,'A','admin'),(9,'B','technician'),(10,'C','admin'),(11,'D','supervisor'),(12,'E','manager'),(13,'F','shift foreman');
      CREATE TABLE public.roles_config(id int, admin_password text, technician_password text,manager_password text,planner_password text, shift_foreman_password text);
      INSERT INTO public.roles_config VALUES(1,'admin-demo','tech-demo','manager-demo','planner-demo','shift-demo');`);
    await db.query(fixture("800_personal.check.sql"));
    await db.exec(fixture("801_personal.up.sql").replace("current_database()<>'astircmms'","false")
      .replace("session_user<>'astir_cmms_prod' OR current_user<>'astircmms_user'","false"));
    assert.equal((await disabled()).status,204);
    simulateFailure=true;
    assert.equal((await (await login(8,"admin-demo")).json()).utilitiesSessionUnavailable,true);
    simulateFailure=false;
    assert.equal((await post("login",8,"admin-demo")).status,410);
    const key=env.CMMS_ADMIN_RECOVERY_KEY,personal=secret()+"A1!";
    for(const [id,p] of [[8,"admin-demo"],[9,"tech-demo"],[11,"planner-demo"],[12,"manager-demo"],[13,"shift-demo"]])
      assert.equal((await login(id,p)).status,200);
    for(const id of [9,10])assert.equal((await login(id,key,true)).status,401);
    assert.equal((await login(8,key,true)).status,200);
    assert.equal((await post("personal/issue",9,key)).status,401);
    const ownerCode=await issue(8,key);
    for(const invalid of ["Abcdef1!", "abcdefg1!", "Abcdefgh!", "Abcdefgh1", "Abcd efg1", " Abcdef1! "])
      assert.equal((await activate(8,ownerCode,invalid)).status,400);
    assert.equal((await login(8,"admin-demo")).status,200);
    assert.equal((await activate(8,ownerCode,personal)).status,200);
    assert.equal((await disabled()).status,401);
    assert.equal((await activate(8,ownerCode,secret())).status,401);
    assert.equal((await login(8,"admin-demo")).status,401);
    assert.equal((await login(8,personal)).status,200);
    assert.equal((await login(8,key,true)).status,200);
    const expired=await issue(9,personal);
    await db.exec("UPDATE cmms_auth.personal_credentials SET expires_at=now()-interval '1 minute' WHERE technician_id=9");
    assert.equal((await activate(9,expired,secret()+"A1!")).status,401);
    const techCode=await issue(9,personal),techPassword="Αβγδεζη1!";
    assert.equal((await activate(9,techCode,techPassword)).status,200);
    assert.equal((await login(9,techPassword)).status,200);
    const reset=await issue(9,personal);
    assert.equal((await db.query("SELECT FROM cmms_auth.utilities_sessions WHERE technician_id=9")).rows.length,0);
    for(const p of [techPassword,"tech-demo"])assert.equal((await login(9,p)).status,401);
    assert.equal((await activate(9,reset,"abcdefghi")).status,400);
    assert.equal((await activate(9,reset,"ABCDEFG1#")).status,200);
    await db.exec("UPDATE public.technicians SET active=false WHERE id=8");
    assert.equal((await login(8,key,true)).status,401);
    await db.exec("UPDATE public.technicians SET active=true,role='planner' WHERE id=8");
    assert.equal((await login(8,key,true)).status,401);
    await db.exec("UPDATE public.technicians SET role='admin' WHERE id=8");
    const status=await db.query(fixture("802_personal.verify.sql"));
    assert.equal(status.rows.filter(t=>t.login_mode==="PERSONAL").length,2);
    assert.ok(status.rows.find(t=>t.id===8).last_recovery);
    console.log("PASS legacy roles, owner isolation, reset, expiry, replay, session revocation and audit");
  }finally{server.close();await db.close()}
})().catch(e=>{console.error(e.message,e.stack?.split("\n").find(line=>line.includes("personal.test.cjs")));process.exitCode=1});
