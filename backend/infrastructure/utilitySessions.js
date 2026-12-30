import {createHash,randomBytes} from "node:crypto";

// The selector identifies the login across tabs. It is never sufficient by
// itself. The independent random secret only travels in the HTTPS cookie.
const cookie="__Host-astir-ut";
const options={httpOnly:true,secure:true,sameSite:"strict",path:"/"};
const day=86400000;
function secret(req){
  return /(?:^|;\s*)__Host-astir-ut=([0-9a-f]{64})(?:;|$)/.exec(req.get("cookie")||"")?.[1];
}
function digest(value){
  return createHash("sha256").update(value).digest("hex");
}
function remember(res,value){
  res.cookie(cookie,value,{...options,maxAge:365*day});
}
export function utilitySessions(pool){
  const query=(text,values)=>pool.query({text,values,query_timeout:3500});
  async function revoke(req,selector){
    const value=secret(req);
    if(!value||!selector)return false;
    const result=await query("DELETE FROM cmms_auth.utilities_sessions WHERE selector=$1 AND secret_hash=$2",
      [selector,digest(value)]);
    return result.rowCount===1;
  }
  async function start(req,res,id,role,selector,db){
    const old=secret(req);
    const value=randomBytes(32).toString("hex");
    const write=db?((text,values)=>db.query({text,values,query_timeout:3500})):query;
    await write(`WITH cleanup AS (
      DELETE FROM cmms_auth.utilities_sessions WHERE secret_hash=$1 OR refreshed_at<=now()-interval '365 days'
    )
    INSERT INTO cmms_auth.utilities_sessions(selector,secret_hash,technician_id,login_role)
    VALUES($2,$3,$4,$5)`,[old?digest(old):null,selector,digest(value),id,role]);
    remember(res,value);
  }
  async function read(req,res,selector){
    const value=secret(req);
    if(!value||!selector)return null;
    const args=[selector,digest(value)];
    const {rows:[session]}=await query(`SELECT s.technician_id AS id,s.login_role AS role,
      EXISTS (SELECT FROM public.technicians t WHERE t.id=s.technician_id AND t.active IS TRUE
        AND t.is_user IS TRUE AND (lower(trim(t.role::text))=s.login_role OR
          (s.login_role='planner' AND lower(trim(t.role::text))='supervisor'))) AS valid,
      refreshed_at<now()-interval '1 day' AS renew FROM cmms_auth.utilities_sessions s
      WHERE selector=$1 AND secret_hash=$2 AND refreshed_at>now()-interval '365 days'`,args);
    if(!session)return null;
    if(!session.valid){
      await revoke(req,selector);
      return null;
    }
    // Renew at most daily. Do not write on each workspace refresh.
    if(session.renew){
      const updated=await query(`UPDATE cmms_auth.utilities_sessions SET refreshed_at=now()
        WHERE selector=$1 AND secret_hash=$2 AND refreshed_at<now()-interval '1 day'`,args);
      if(updated.rowCount)remember(res,value);
    }
    return session;
  }
  async function logout(req,res,selector){
    if(await revoke(req,selector))res.clearCookie(cookie,options);
  }
  async function endPrevious(req,res){
    const value=secret(req);
    if(value){
      res.clearCookie(cookie,options);
      await query("DELETE FROM cmms_auth.utilities_sessions WHERE secret_hash=$1",[digest(value)]);
    }
    return null;
  }
  return {start,read,logout,endPrevious};
}
