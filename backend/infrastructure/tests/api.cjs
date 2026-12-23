const assert = require("node:assert/strict");
const express = require("express");
const {once} = require("node:events");
async function run(){
 const {mountUtilities,readerConfig,systemsSQL,systemAssetsSQL} = await import("../utilities.js");
 const env={UTILITIES_ENABLED:"true", UTILITIES_DATABASE_URL:"postgres://astir_utilities_reader:mock@example.invalid/astircmms"};
 const app=express();
 assert.equal(mountUtilities(app,{},{}),null);
 assert.equal(readerConfig({...env,UTILITIES_DATABASE_URL:env.UTILITIES_DATABASE_URL+"?sslmode=disable"}),null);
 assert.equal(readerConfig({...env,UTILITIES_DATABASE_URL:env.UTILITIES_DATABASE_URL.replace("astir_utilities_reader","other")}),null);
 let admin=true, reads=0, failed=false;
 const api=mountUtilities(app,{async query(q){ assert.deepEqual(q.values,[42]);return {rowCount:admin?1:0}; }},env,
   async config=>{
    assert.equal(config.ssl.rejectUnauthorized,true);
    return {on(){},async query(sql,args){
      if(sql===systemAssetsSQL){
        assert.deepEqual(args,['U-SYS-001']);
        return {rows:[{code:"U-M-001"}]};
      }
      assert.equal(sql,systemsSQL);reads++;if(failed)throw Error("private");return {rows:[{code:"U-SYS-001"}]};
    }};
   });
 const server=app.listen(0,"127.0.0.1");
 try{
   await once(server,"listening");
   const base="http://127.0.0.1:"+server.address().port+"/api/utilities/";
   const call=(token,method="GET")=>fetch(base+(method==="DELETE"?"session":"systems"),
     {method,headers:{"x-cmms-role":"admin",Authorization:"Bearer "+token}});
   assert.equal((await call("fake")).status,401);
   assert.equal(reads,0);
   const token=api.issue(42).utilitiesToken;
   const detail=(code,auth=token)=>fetch(base+'systems/'+code+'/assets',{headers:{Authorization:'Bearer '+auth}});
   assert.equal((await detail('U-SYS-001','fake')).status,401);
   assert.equal((await detail('F-SYS-001')).status,400);
   assert.deepEqual(await (await detail('U-SYS-001')).json(),{assets:[{code:'U-M-001'}]});
   assert.equal((await call(token,"POST")).status,404);
   const ok=await call(token);
   assert.equal(ok.status,200);
   assert.equal((await ok.json()).systems[0].code,"U-SYS-001");
   failed=true;
   const bad=await call(token);
   assert.equal(bad.status,503);
   assert.ok(!(await bad.text()).includes("private"));
   admin=false;
   assert.equal((await detail('U-SYS-001',api.issue(42).utilitiesToken)).status,403);
   assert.equal((await call(token)).status,403);
   assert.equal((await call(token)).status,401);
   const second=api.issue(42).utilitiesToken;
   assert.equal((await call(second,"DELETE")).status,204);
   assert.equal((await call(second)).status,401);
   assert.equal(reads,2);
   console.log("PASS API disabled by default, identity, authorization, read-only, outage, role change and logout");
 }finally{server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
