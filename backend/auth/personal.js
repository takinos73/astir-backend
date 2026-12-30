// Phase 8.0.2. Role passwords only apply until first enrollment.
import {createHash,randomBytes,scrypt,timingSafeEqual} from "node:crypto";
import {promisify} from "node:util";

const derive=promisify(scrypt);
const digest=value=>createHash("sha256").update(value).digest("hex");
const same=(a,b)=>typeof a==="string"&&typeof b==="string"&&b.length>0&&
  timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)));
const validId=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const validSecret=s=>typeof s==="string"&&s.length>0&&s.length<=512&&!s.includes("\0");
const fail=(status=401)=>{throw Object.assign(Error("Access denied"),{authStatus:status})};
const normalize=role=>new Map([["technician","technician"],["planner","planner"],["supervisor","planner"],
  ["manager","manager"],["shift_foreman","shift_foreman"],["shift foreman","shift_foreman"],["admin","admin"]])
  .get(String(role).trim().toLowerCase());

async function passwordHash(password,salt=randomBytes(16).toString("hex")){
  const key=await derive(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
  return "s1$"+salt+"$"+key.toString("hex");
}
async function matches(password,hash){
  if(!/^s1\$[0-9a-f]{32}\$[0-9a-f]{64}$/.test(hash||""))return false;
  return same(await passwordHash(password,hash.split("$")[1]),hash);
}

export function mountPersonal(app,pool,utilities,env=process.env){
  const owner=Number(env.CMMS_RECOVERY_ADMIN_ID);
  const key=env.CMMS_ADMIN_RECOVERY_KEY;
  const configured=validId(owner)&&validSecret(key)&&key.trim()===key&&key.length>=24;
  let installed=false,working=0;
  const attempts=new Map();
  function limit(bucket){
    const now=Date.now();
    for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);
    const v=attempts.get(bucket)||{until:now+60000,count:0};
    if(v.count>=8||attempts.size>=2048)fail(429);
    v.count++;attempts.set(bucket,v);
  }
  async function ready(){
    if(!installed){
      const {rows:[r]}=await pool.query("SELECT to_regclass('cmms_auth.personal_credentials') IS NOT NULL AS installed");
      installed=r.installed;
    }
    if(!installed||configured)return installed;
    // Removing the recovery settings must never reopen legacy access after enrollment.
    const {rows:[r]}=await pool.query("SELECT EXISTS(SELECT FROM cmms_auth.personal_credentials WHERE enrolled) AS used");
    return r.used;
  }
  async function user(db,id){
    const {rows:[row]}=await db.query(`SELECT t.id,t.name,t.role,c.* FROM public.technicians t
      LEFT JOIN cmms_auth.personal_credentials c ON c.technician_id=t.id
      WHERE t.id=$1 AND t.active IS TRUE AND t.is_user IS TRUE`,[id]);
    const role=normalize(row?.role);
    if(!role)fail();
    return {...row,role};
  }
  const audit=(db,actor,id,action)=>db.query(
    "INSERT INTO cmms_auth.access_events(actor_id,technician_id,action) VALUES($1,$2,$3)",[actor,id,action]);
  async function shared(db){
    const {rows:[r]}=await db.query(`SELECT admin_password,planner_password,manager_password,
      technician_password,shift_foreman_password FROM public.roles_config ORDER BY id DESC LIMIT 1`);
    return r||{};
  }
  async function recovery(db,u,password){
    return configured&&u.id===owner&&u.role==="admin"&&same(password,key)&&
      !Object.values(await shared(db)).some(s=>same(key,s));
  }
  async function transaction(ids,fn){
    const db=await pool.connect();
    try{
      await db.query("BEGIN");
      await db.query("SET LOCAL lock_timeout='2s'");
      for(const id of [...new Set(ids)].sort((a,b)=>a-b))
        await db.query("SELECT pg_advisory_xact_lock(802,$1::integer)",[id]);
      const result=await fn(db);
      await db.query("COMMIT");
      return result;
    }catch(error){await db.query("ROLLBACK");throw error}
    finally{db.release()}
  }
  const route=fn=>async(req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    try{await fn(req,res,next)}
    catch(e){
      const status=e.authStatus||503;
      if(status===503)console.error("[personal-access] unavailable");
      res.status(status).json({error:status===429?"retry":status===503?"unavailable":"denied"});
    }
  };
  app.get("/auth/personal/status",route(async(req,res)=>{
    const enabled=configured&&await ready();
    res.json(enabled?{enabled,owner}:{enabled});
  }));
  // A role-only endpoint cannot identify which users have migrated.
  app.post(["/auth/login","/auth/update-credentials"],route(async(req,res,next)=>{
    if(await ready())return res.sendStatus(410);
    next();
  }));
  for(const action of ["login-v2","issue","activate"]){
    app.post("/auth/"+(action==="login-v2"?action:"personal/"+action),route(async(req,res,next)=>{
      const b=req.body||{},id=b.technician_id,login=action==="login-v2",recover=login&&b.recovery===true;
      if(!await ready()){
        if(login&&!recover)return next();
        fail(503);
      }
      if(!req.is("application/json")||!validId(id)||!validSecret(b.password))fail(400);
      if(!login&&!configured)fail(503);
      const bucket=action==="issue"?"issue":recover?"recovery:"+id:action+":"+id;
      limit(bucket);
      if(working>=2)fail(429);
      working++;
      try{
        if(login){
          const result=await transaction([id],async db=>{
            const u=await user(db,id);
            if(recover){
              if(!await recovery(db,u,b.password))return null;
              await audit(db,id,id,"RECOVERY");
            }else if(u.enrolled){
              if(u.login_role!==u.role||!await matches(b.password,u.password_hash))fail();
            }else if(!same(b.password,(await shared(db))[u.role+"_password"]))fail();
            await db.query("SAVEPOINT utility_login");
            let session;
            try{
              session=await utilities?.issue(id,u.role,req,res,db);
            }catch{
              await db.query("ROLLBACK TO SAVEPOINT utility_login");
              session={utilitiesSessionUnavailable:true};
              console.warn("[personal-access] utility session unavailable");
            }
            return {success:true,technician_id:id,technician_name:u.name,role:u.role,...session};
          });
          if(!result){
            if(id===owner)await audit(pool,id,id,"RECOVERY_DENIED");
            fail();
          }
          attempts.delete(bucket);
          return res.json(result);
        }
        const result=await transaction(action==="issue"?[owner,id]:[id],async db=>{
          const u=await user(db,id);
          if(action==="issue"){
            const admin=await user(db,owner);
            if(admin.role!=="admin")fail();
            // The recovery key can bootstrap or recover only its own account.
            if(id===owner){
              if(!await recovery(db,admin,b.password))fail();
            }else if(admin.login_role!=="admin"||!await matches(b.password,admin.password_hash))fail();
            const token=randomBytes(18).toString("base64url");
            await db.query(`INSERT INTO cmms_auth.personal_credentials
              (technician_id,login_role,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')
              ON CONFLICT(technician_id) DO UPDATE SET login_role=excluded.login_role,
              password_hash=NULL,token_hash=excluded.token_hash,expires_at=excluded.expires_at,changed_at=now()`,
              [id,u.role,digest(token)]);
            await audit(db,owner,id,u.enrolled?"RESET":"ISSUE");
            if(!u.enrolled)return {token};
            await db.query("DELETE FROM cmms_auth.utilities_sessions WHERE technician_id=$1",[id]);
            return {token,revoke:true};
          }
          if(!validSecret(b.token)||u.login_role!==u.role||!same(digest(b.token),u.token_hash))fail();
          // Check complexity only when setting a password, never on login.
          if([...b.password.trim()].length<9||!/\p{Lu}/u.test(b.password)||
            !/\p{Nd}/u.test(b.password)||!/[\p{P}\p{S}]/u.test(b.password)||
            same(b.password,key)||same(b.password,b.token)||
            Object.values(await shared(db)).some(s=>same(b.password,s)))fail(400);
          const hash=await passwordHash(b.password);
          const update=await db.query(`UPDATE cmms_auth.personal_credentials SET enrolled=true,
            password_hash=$3,token_hash=NULL,expires_at=NULL,changed_at=now()
            WHERE technician_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() RETURNING technician_id`,[id,u.token_hash,hash]);
          if(update.rows.length!==1)fail();
          await audit(db,id,id,"ACTIVATE");
          await db.query("DELETE FROM cmms_auth.utilities_sessions WHERE technician_id=$1",[id]);
          return {revoke:true};
        });
        if(result.revoke)utilities?.revokeUser(id);
        attempts.delete(bucket);
        res.json({success:true,token:result.token});
      }finally{working--}
    }));
  }
}
