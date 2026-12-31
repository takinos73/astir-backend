import {documentStore,uploadVisit,fileSQL,areasSQL} from "./systemPP.js";
import {dashboardSQL} from "./dashboard.js";
import {assignmentSnapshot,assignBatch} from "../assignments/service.js";
import {workspaceSQL,workspaceCountQuery,assignedDoneQuery,historyBounds} from "./workspace.js";
import {breakdownSQL,saveBreakdownSQL,validBreakdown,impactTotals} from "./breakdowns.js";
import { randomBytes } from "node:crypto";
import {utilitySessions} from "./utilitySessions.js";
import {linkSQL,productionHistorySQL,utilityHistorySQL,reliability} from "./equipmentHistory.js";
import {preventiveSQL,linkedPreventiveSQL,gasLinkSQL,gasVisitsSQL,savePreventiveSQL,validPreventive,completePackage} from "./preventive.js";
import {plannedSQL,savePlannedSQL,validOrder,roster} from "./planned.js";
import {profileSQL,saveProfileSQL,validProfile} from "./profiles.js";
import {mappingSQL,applyMappingSQL,mappingValues,mappingConflict,manageSQL,inventorySQL,iconsSQL,revision} from "./mapping.js";

const READER = "astir_utilities_reader";
const WRITER = "astir_utilities_writer";
export const saveSystemSQL = "SELECT infrastructure.save_utility_system($1,$2,$3,$4,$5,$6) AS code";

function systemValues(body, code, id) {
  const {name,description,previous} = body || {};
  const valid = (value,max) => typeof value === "string" && value.length <= max && !value.includes("\0");
  if (!valid(name,160) || !name.trim() || !valid(description,2000) ||
      Object.keys(body).some(k => !["name","description",...(code ? ["previous"] : [])].includes(k))) return null;
  if (code && (typeof previous?.name !== "string" ||
      !(previous.description === null || typeof previous.description === "string"))) return null;
  return [code ?? null,name.trim().replace(/\s+/g," "),description.trim() || null,
    previous?.name ?? null,previous?.description ?? null,"technician:" + id];
}
const TTL = 60 * 60 * 1000;

// Never print raw driver messages, connection settings, SQL, tokens or stacks.
const failureCodes = new Map([
  ["dns", ["ENOTFOUND", "EAI_AGAIN"]],
  ["network", ["ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "EHOSTUNREACH", "EPIPE", "08006", "08001"]],
  ["connect_timeout", ["ETIMEDOUT"]],
  ["tls", ["ERR_TLS_CERT_ALTNAME_INVALID", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID"]],
  ["password", ["28P01"]],
  ["authorization", ["28000"]],
  ["permissions", ["42501"]],
  ["connection_limit", ["53300"]],
  ["database_unavailable", ["57P03", "57P01", "3D000"]],
  ["query_canceled", ["57014"]],
  ["sql", ["42P01", "42703", "42883", "42601", "3F000"]],
  ["driver", ["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"]]
].flatMap(([category, codes]) => codes.map(code => [code, category])));

function logFailure(stage, error, started) {
  const code = error?.code;
  let category = failureCodes.get(code);
  if (!category) {
    const message = typeof error?.message === "string" ? error.message : "";
    if (/connection timeout|timeout expired|timeout exceeded when trying to connect/i.test(message)) category = "connect_timeout";
    else if (/query read timeout/i.test(message)) category = "query_timeout";
    else if (/SSL|TLS|certificate/i.test(message)) category = "tls";
    else if (/connection terminated|connection closed/i.test(message)) category = "disconnected";
    else if (error?.severity) category = "database";
    else category = "unknown";
  }
  const elapsed = started === undefined ? "" : ` elapsed_ms=${Date.now() - started}`;
  console.warn(`[utilities] stage=${stage} category=${category} code=${failureCodes.has(code) ? code : "unlisted"}${elapsed}`);
}

export const systemsSQL = `
  SELECT code, name, description, equipment_count, area_count, location_count
  FROM infrastructure.utility_systems
  WHERE current_user = 'astir_utilities_reader' AND session_user = current_user
  ORDER BY length(code), code`;

export const systemAssetsSQL = `
  SELECT code, kind, name, description, equipment_type, maker, model, serial_number,
         bounds, location_code, location_name, area_name
  FROM infrastructure.utility_assets
  WHERE current_user = 'astir_utilities_reader' AND session_user = current_user
    AND system_code = $1
  ORDER BY kind, length(code), code`;

export function readerConfig(env) {
  if (env.UTILITIES_ENABLED !== "true" || !env.UTILITIES_DATABASE_URL) return null;
  return connection(env.UTILITIES_DATABASE_URL, READER);
}

function connection(value, role) {
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || url.username !== role ||
        !url.password || !url.hostname || url.search || url.hash || url.pathname !== "/astircmms") return null;
    return {
      host: url.hostname, port: Number(url.port || 5432), database: "astircmms",
      user: role, password: decodeURIComponent(url.password),
      ssl: { rejectUnauthorized: true }, application_name: role === READER ? "astir-utilities" : "astir-utilities-writer",
      options: role === READER ? "-c default_transaction_read_only=on -c search_path=pg_catalog" : "-c search_path=pg_catalog",
      max: 2, connectionTimeoutMillis: 3500, idleTimeoutMillis: 15000,
      statement_timeout: 4000, query_timeout: 5500
    };
  } catch { return null; }
}

export function mountUtilities(app, identityPool, env = process.env, makePool = async config => {
  const { default: pg } = await import("pg");
  return new pg.Pool(config);
}) {
  const config = readerConfig(env);
  if (!config) return null;
  const sessions = new Map();
  const durable=env.UTILITIES_PERSISTENT_SESSIONS==="true"?utilitySessions(identityPool):null;
  let reader, writer;
  const candidate = env.UTILITIES_SYSTEM_WRITES === "true" && connection(env.UTILITIES_WRITER_DATABASE_URL, WRITER);
  const writable = !!candidate && candidate.host === config.host && candidate.port === config.port;
  const mapping = writable && env.UTILITIES_MAPPING_ENABLED === "true";
  const inventory = mapping && env.UTILITIES_INVENTORY_ENABLED === "true";
  const profiles = inventory && env.UTILITIES_PROFILES_ENABLED === "true";
  const planned = profiles && env.UTILITIES_PLANNED_ENABLED === "true";
  const breakdowns = profiles && env.UTILITIES_BREAKDOWNS_ENABLED === "true";
  const preventive = planned && env.UTILITIES_PREVENTIVE_ENABLED === "true";
  const systemPP=preventive&&env.UTILITIES_SYSTEM_PP==="true";
  const documents=documentStore(env);
  const assignedDoneSQL=assignedDoneQuery(systemPP),workspaceCountSQL=workspaceCountQuery(systemPP);
  const historyEnabled=preventive&&breakdowns&&env.UTILITIES_EQUIPMENT_HISTORY==="true";
  function getReader() {
    reader ??= makePool(config).then(pool => {
      pool.on("error", error => logFailure("reader_idle", error));
      return pool;
    }).catch(error => { reader = undefined; throw error; });
    return reader;
  }
  const route = "/api/utilities/systems";
  const unified=planned && preventive && breakdowns && env.UTILITIES_UNIFIED_TASKS==="true";
  const teamRead=unified && env.UTILITIES_TEAM_READ==="true";
  const eligible=role=>role==="admin"||(teamRead&&["planner","technician"].includes(role));
  // Presentation only. This list never grants access or changes write permissions.
  const defaultRoles=new Set((env.UTILITIES_UNIFIED_DEFAULT_ROLES||"")
    .split(",").map(value=>value.trim().toLowerCase()));
  const plannerWrites=teamRead && env.UTILITIES_PLANNER_TASK_WRITES==="true";
  const technicianDone=teamRead && env.UTILITIES_TECHNICIAN_DONE==="true";
  const workspaceRoute="/api/utilities/workspace";
  const assignments=unified&&env.CMMS_TASK_ASSIGNMENTS==="true";
  const assignmentRoute=workspaceRoute+"/assignments";
  if(assignments){
    app.get(assignmentRoute,handle);
    app.post(assignmentRoute,handle);
  }
  function getWriter(){
    writer ??= makePool(candidate).then(pool => {
      pool.on("error", error => logFailure("writer_idle",error));
      return pool;
    }).catch(error => { writer = undefined; throw error; });
    return writer;
  }
  const dashboardRoute="/api/utilities/dashboard";
  const dashboard=unified && historyEnabled && systemPP && env.UTILITIES_DASHBOARD_PREVIEW==="true";
  if(dashboard)app.get(dashboardRoute,handle);
  if(unified)app.get(workspaceRoute,handle);
  const plannedRoute=route+"/:code/assets/:asset/planned";
  const preventiveRoute=route+"/:code/assets/:asset/preventive";
  const breakdownRoute=route+"/:code/assets/:asset/breakdowns";
  const historyRoute=route+"/:code/assets/:asset/equipment-history";
  if(historyEnabled)app.get(historyRoute,handle);
  if(breakdowns){
    app.get(breakdownRoute,handle);
    app.post(breakdownRoute,handle);
  }
  if(preventive){
    app.get(preventiveRoute,handle);
    app.post(preventiveRoute,handle);
  }
  if(planned){
    app.get(plannedRoute,handle);
    app.post(plannedRoute,handle);
  }
  const inventoryRoutes=[route, route + "/:code/assets"];
  app.get(inventoryRoutes, handle);
  if(profiles){
    const profileRoute=route+"/:code/assets/:asset/profile";
    app.get(profileRoute,handle);
    app.patch(profileRoute,handle);
  }
  if (writable) {
    app.post(route, handle);
    app.patch(route + "/:code", handle);
    if (mapping) app.post(route + "/:code/mapping", handle);
  }
  async function handle(req, res) {
    res.set("Cache-Control", "private, no-store");
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1];
    let session;
    try {
      session=durable?await durable.read(req,res,token):sessions.get(token);
    } catch(error) {
      logFailure("session_read",error,Date.now());
      return res.sendStatus(503);
    }
    if (!session || !eligible(session.role) || (!durable && session.expiry <= Date.now())) {
      sessions.delete(token);
      return res.status(401).json({ error: "Login required" });
    }
    const current=async()=>durable?!!(await durable.read(req,res,token)):
      sessions.get(token)===session && session.expiry>Date.now();
    const code = req.params.code;
    const asset=req.params.asset;
    const incident=breakdowns && req.route.path===breakdownRoute;
    const orders=planned && req.route.path===plannedRoute;
    const maintenance=preventive && req.route.path===preventiveRoute;
    const systemTarget=systemPP&&maintenance&&asset===code;
    const bulk=maintenance&&req.body?.op==="BULK_DONE";
    if(asset!==undefined && !systemTarget && !/^U-[MZ]-[0-9]{3,19}$/.test(asset))return res.sendStatus(400);
    if (code !== undefined && !/^U-SYS-[0-9]{3,19}$/.test(code)) {
      return res.status(400).json({ error: "Invalid system code" });
    }
    const started = Date.now();
    let stage = "role_check";
    try {
      // The CMMS pool handles identity, roster and linked Production history.
      const user = !durable && await identityPool.query({
        text: `SELECT 1 FROM public.technicians WHERE id=$1 AND active IS TRUE
          AND is_user IS TRUE AND lower(trim(role::text))=ANY($2::text[])`,
        values: [session.id,session.role==="planner"?["planner","supervisor"]:[session.role]], query_timeout: 3500
      });
      if (!durable && !user.rowCount) {
        sessions.delete(token);
        return res.sendStatus(403);
      }
      if(!durable && !(await current()))return res.sendStatus(401);
      // Only the existing task operations can be delegated. Inventory and
      // breakdown lifecycle actions remain Admin-only.
      const planner=session.role==="planner"&&plannerWrites;
      const technician=session.role==="technician"&&technicianDone;
      if(assignments&&req.route.path===assignmentRoute){
        const manage=session.role==="admin"||planner;
        if(req.method==="GET"){
          stage="assignment_read";
          const result=await assignmentSnapshot(identityPool,await getReader(),session,manage,systemPP);
          if(!await current())return res.sendStatus(401);
          return res.json(result);
        }
        if(!manage)return res.sendStatus(403);
        if(!req.is("application/json"))return res.sendStatus(400);
        stage="mapping_save";
        const receipt=await assignBatch({identity:identityPool,getReader,getWriter,session,current,
          systems:systemPP,body:req.body});
        return receipt===400?res.sendStatus(400):res.json({receipt});
      }
      if(session.role!=="admin"){
        // The Planner may browse active inventory independently of task writes.
        // Return only the public fields of the reader views, never the admin registry.
        if(session.role==="planner" && teamRead && req.method==="GET" && req.route.path===inventoryRoutes){
          if(req.query.inventory!==undefined)return res.sendStatus(403);
          stage="planner_inventory";
          const pool=await getReader();
          const {rows}=code===undefined?await pool.query(systemsSQL):await pool.query(systemAssetsSQL,[code]);
          if(!(await current()))return res.sendStatus(401);
          return res.json(code===undefined?{systems:rows,canManageSystems:false}:{assets:rows});
        }
        const workspaceRead=teamRead&&req.method==="GET"&&(req.route.path===workspaceRoute||(dashboard&&req.route.path===dashboardRoute));
        const taskRead=planner&&req.method==="GET"&&(orders||maintenance||incident&&req.query.history!=="2");
        const ops=orders?["EDIT","DONE","UNDO"]:maintenance?["DONE","UNDO","ASSIGN"]:incident?["DONE"]:[];
        const taskWrite=planner&&req.method==="POST"&&(bulk||ops.includes(req.body?.op)||
          (maintenance&&req.body?.op==="REOPEN"&&req.body.kind==="PM"));
        const ownDone=technician&&req.method==="POST"&&(orders||incident||maintenance)&&(bulk||req.body?.op==="DONE");
        if(!workspaceRead&&!taskRead&&!taskWrite&&!ownDone)return res.sendStatus(403);
      }
      if (req.method === "POST" || req.method === "PATCH") {
        const mapped = req.method === "POST" && code !== undefined && !asset;
        const styled = inventory && !mapped && req.body?.icon !== undefined;
        const managed = styled || (mapped && ["EDIT","ARCHIVE","RESTORE"].includes(req.body?.op));
        let values;
        if(orders||maintenance||incident){
          if(technician&&Object.hasOwn(req.body,"person"))return res.sendStatus(403);
          let p=technician&&(orders||maintenance)?{...req.body,person:Number(session.id)}:req.body;
          if(bulk){
            const {steps,...common}=p;
            if(!Array.isArray(steps)||!steps.length||steps.length>100||
               new Set(steps.map(s=>s?.index)).size!==steps.length||
               Object.keys(common).some(k=>!["op","id","revision","version","person","executedAt","note"].includes(k))||
               steps.some(s=>!s||Object.keys(s).length!==2||!Object.hasOwn(s,"index")||!Object.hasOwn(s,"actual")||
                 !validPreventive({...common,op:"DONE",...s},systemTarget)))return res.sendStatus(400);
            p={...common,op:"DONE",...steps[0]};
            const check=await (await getReader()).query(
              `SELECT 1 FROM infrastructure.utility_preventive
               WHERE system_code=$1 AND code=$2 AND kind='PP' AND id=$3 AND revision=$4 AND version=$5
               AND NOT EXISTS (SELECT FROM unnest($6::int[]) AS selected(idx)
                 WHERE steps->idx IS NULL OR (steps->idx) ? 'log'
                   OR ($7::text IS NOT NULL AND steps->idx->>'assignee' IS DISTINCT FROM $7::text))`,
              [code,asset,p.id,p.revision,p.version,steps.map(s=>s.index),technician?String(session.id):null]);
            if(!check.rows.length)return res.status(409).json({error:"stale"});
          }
          if(!req.is("application/json")||!(incident?validBreakdown(p):maintenance?validPreventive(p,systemTarget):validOrder(p)))return res.status(400).json({error:"Invalid order"});
          if(technician){
            const finished=incident?p.workEnd:p.executedAt;
            if(finished&&Date.parse(finished)<Date.now()-7*86400000)return res.status(400).json({error:"executionDate"});
            stage="assignment_check";
            const match=await (await getReader()).query(assignedDoneSQL,
              [session.id,code,asset,incident?"BD":maintenance?"Preventive":"Planned",p.id,p.revision,p.version,p.index??null]);
            if(!match.rows.length)return res.status(409).json({error:"assignment"});
          }
          const name=p.person?(await roster(identityPool,session,p.person))[0]?.name:null;
          if(p.person&&!name)return res.status(400).json({error:"technician"});
          values=[code,asset,{...p,name,...(technician&&!incident?{own:true}:{}),
            ...(maintenance&&p.op==="REOPEN"?{actorRole:session.role}:{})},"technician:"+session.id];
        }else if(asset){
          if(!validProfile(req.body,asset))return res.status(400).json({error:"Invalid profile"});
          values=[code,asset,req.body,"technician:"+session.id];
        }else if (styled) {
          const {icon,revision:version,...fields}=req.body;
          if ((icon!==null && !["air","cold","hot","gas","ac","power","water","fan","box"].includes(icon)) ||
              (code && !revision(version)) || !systemValues(fields,code,session.id)) {
            return res.status(400).json({error:"Invalid fields"});
          }
          values=[code??null,"SYSTEM",{name:fields.name,description:fields.description,icon,revision:version},"technician:"+session.id];
        } else {
          values = mapped ? mappingValues(req.body,code,session.id,inventory) : systemValues(req.body,code,session.id);
        }
        if (!values || !req.is("application/json")) return res.status(400).json({error:"Invalid fields"});
        if (mapped) {
          stage = "mapping_check";
          const snapshot = (await (await getReader()).query(mappingSQL)).rows[0];
          const conflict = mappingConflict(values,snapshot);
          if (conflict) return res.status(409).json({error:conflict});
        }
        stage = "writer_init";
        const pool = await getWriter();
        if (!(await current())) return res.sendStatus(401);
        if((orders||maintenance)&&values[2].executedAt){
          const ready=await pool.query("SELECT 1 FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname=$1 AND prosrc LIKE '%executedAt%'",
            [orders?"save_planned":"save_preventive"]);
          if(!ready.rows.length)return res.status(409).json({error:"executionUpgrade"});
        }
        if(incident){
          stage="breakdown_save";
          const {rows}=await pool.query(saveBreakdownSQL,values);
          return res.json({number:rows[0].number});
        }
        if(maintenance){
          stage="preventive_save";
          const save=async()=>{
            if(!(await current()))throw Object.assign(Error("Expired"),{code:"42501"});
            if(bulk)return completePackage(pool,values,req.body.steps,current);
            return pool.query(savePreventiveSQL,values);
          };
          const {rows}=values[2].op==="DOCUMENT"?await uploadVisit(documents,values,save):await save();
          return res.json({number:rows[0].number});
        }
        if(orders){
          stage="mapping_save";
          const {rows}=await pool.query(savePlannedSQL,values);
          return res.json({wo:rows[0].wo});
        }
        if(asset){
          stage="mapping_save";
          const {rows}=await pool.query(saveProfileSQL,values);
          return res.json({code:asset,version:rows[0].version});
        }
        stage = mapped ? "mapping_save" : "system_save";
        const { rows } = await pool.query(managed ? manageSQL : mapped ? applyMappingSQL : saveSystemSQL,values);
        return res.status(code ? 200 : 201).json({code:rows[0].code});
      }
      stage = "reader_init";
      const pool = await getReader();
      if(dashboard && req.route.path===dashboardRoute){
        stage="dashboard_read";
        const {rows}=await pool.query(dashboardSQL);
        if(!(await current()))return res.sendStatus(401);
        return res.json({targets:rows});
      }
      if(historyEnabled&&req.route.path===historyRoute){
        if(session.role!=="admin")return res.sendStatus(403);
        stage="history_link";
        const {rows:[link]}=await pool.query(linkSQL,[code,asset]);
        if(!link)return res.sendStatus(404);
        stage="equipment_history";
        const {rows:[production]}=await identityPool.query({text:productionHistorySQL,
          values:[link.production_id,link.serial_number,link.production_model],query_timeout:5000});
        if(!production)return res.status(409).json({error:"identity"});
        const {rows:[utilities]}=await pool.query(utilityHistorySQL,[code,asset,link.revision,link.production_id]);
        if(!utilities)return res.status(409).json({error:"identity"});
        if(!(await current()))return res.sendStatus(401);
        return res.json({production,utilities,revision:link.revision,kpi:reliability(production.faults||[])});
      }
      if(unified && req.route.path===workspaceRoute){
        stage="workspace_read";
        const {history="0"}=req.query;
        if(!["0","1"].includes(history))return res.sendStatus(400);
        const bounds=historyBounds(req.query);
        if(!bounds||(bounds.length&&history!=="1"))return res.sendStatus(400);
        const teamList=session.role==="technician";
        const {rows}=await pool.query(workspaceSQL(history==="1",bounds.length>0,false,systemPP,teamList),
          teamList?[...bounds,session.id]:bounds);
        const completed=history==="1"?rows.length:
          (await pool.query(workspaceCountSQL,[])).rows[0].completed;
        if(!(await current()))return res.sendStatus(401);
        // Team detail is built from these fields only, never from an asset's full task list.
        if(session.role!=="admin"&&!planner){
          const visible=rows.map(({system_code,system,code,name,location_name,serial_number,area_name,
            kind,number,title,people,minutes,finished,due,started,cycle,completed,total,
            id,revision,version,task_index,instructions})=>({
            ...(technician?{instructions}:{}),
            ...(assignments&&history!=="1"?{task_index}:{}),
            ...(technician&&history!=="1"&&version?{execution:{id,revision,version,...(task_index!=null?{index:task_index}:{})}}:{}),
            system_code,system,code,name,location_name,serial_number,area_name,
            kind,number,title,people,minutes,finished,due,started,cycle,completed,total
          }));
          return res.json({rows:visible,completed,...(assignments?{assignments:true}:{})});
        }
        return res.json({rows,completed,...(assignments?{assignments:true}:{})});
      }
      if (code !== undefined) {
        stage = "assets_query";
        if(maintenance){
          stage="preventive_read";
          if(systemTarget&&req.query.pdf!==undefined){
            const {pdf,cycle}=req.query;
            if(typeof pdf!=="string"||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(pdf)||
              typeof cycle!=="string"||!/^\d{1,9}$/.test(cycle))return res.sendStatus(400);
            const doc=(await pool.query(fileSQL,[code,pdf,cycle])).rows[0]?.doc;
            if(!doc)return res.sendStatus(404);
            const bytes=await documents.read(doc);
            if(!(await current()))return res.sendStatus(401);
            return res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}).attachment(doc.filename).send(bytes);
          }
          const {page="0",kind="PP"}=req.query;
          if(typeof page!=="string"||!/^\d{1,6}$/.test(page)||!["PP","PM","history"].includes(kind))return res.sendStatus(400);
          const args=[code,asset,kind,Number(page)*10];
          let historyUnavailable=false;
          if(systemTarget&&code==="U-SYS-004"&&session.role==="admin"&&kind!=="PM"){
            try{
              if((await pool.query(gasLinkSQL)).rows.length){
                const {rows:visits}=await identityPool.query({text:gasVisitsSQL,query_timeout:3500});
                historyUnavailable=visits.length!==2||visits.some(v=>v.steps?.length!==6);
                args.push(JSON.stringify(visits.filter(v=>v.steps?.length===6).map(v=>({...v,source:"Production"}))));
              }
            }catch(error){historyUnavailable=true;logFailure("system_pp_history",error,started)}
          }
          const {rows}=await pool.query(args.length===5?linkedPreventiveSQL:preventiveSQL,args);
          if(!rows.length)return res.sendStatus(404);
          if(historyUnavailable)rows[0].historyUnavailable=true;
          if(systemTarget&&!(await current()))return res.sendStatus(401);
          return res.json({...rows[0],...(systemTarget?{areas:(await pool.query(areasSQL,[code])).rows,documents:documents.ready}:{}),people:kind==="history"?[]:await roster(identityPool,session)});
        }
        if(incident){
          const {page="0",history="0"}=req.query;
          if(typeof page!=="string"||!/^\d{1,6}$/.test(page)||!["0","1","2"].includes(history))return res.sendStatus(400);
          const kind=["active","history","deleted"][Number(history)];
          const {rows}=await pool.query(breakdownSQL,[code,asset,kind,Number(page)*10]);
          if(!rows.length)return res.sendStatus(404);
          for(const b of rows[0].rows){
            b.totals=impactTotals(b);
            // Preserve task indices for DONE without exposing deleted task details.
            if(planner)b.tasks=b.tasks.map(t=>t.deleted?{deleted:true}:t);
          }
          if(planner){rows[0].recovery=false;delete rows[0].deleted}
          return res.json({...rows[0],people:kind==="deleted"?[]:await roster(identityPool,session)});
        }
        if(orders){
          const {page="0",history="0"}=req.query;
          if(typeof page!=="string"||!/^\d{1,6}$/.test(page)||!["0","1"].includes(history))return res.sendStatus(400);
          const {rows}=await pool.query(plannedSQL,[code,asset,history==="1",Number(page)*20]);
          if(!rows.length)return res.sendStatus(404);
          return res.json({...rows[0],people:await roster(identityPool,session)});
        }
        if(asset){
          const {rows}=await pool.query(profileSQL,[code,asset]);
          if(historyEnabled&&rows.length&&(asset.startsWith("U-M-")||code==="U-SYS-001")){
            try{
              const {rows:[link]}=await pool.query(linkSQL,[code,asset]);
              if(link&&link.revision===rows[0].revision)rows[0].equipmentHistory=true;
            }catch(error){logFailure("history_link",error,started)}
          }
          if(breakdowns&&rows.length)rows[0].breakdowns=true;
          if(planned&&rows.length)rows[0].planned=true;
          if(preventive&&rows.length)rows[0].preventive=true;
          return rows.length?res.json(rows[0]):res.sendStatus(404);
        }
        if (inventory && req.query.inventory==="1") {
          const {rows}=await pool.query(inventorySQL,[code]);
          return res.json({assets:rows});
        }
        const { rows } = await pool.query(systemAssetsSQL, [code]);
        return res.json({ assets: rows });
      }
      stage = "reader_query";
      const { rows } = await pool.query(systemsSQL);
      stage = "response";
      let registry;
      if (mapping) {
        try {
          registry = (await pool.query(mappingSQL)).rows[0];
          if (!registry || rows.some(s=>!registry.systems[s.code])) throw Error();
          for (const row of rows) row.location_count = Object.keys(registry.systems[row.code].links).length;
        } catch (error) {
          logFailure("mapping_read",error,started);
          registry = null;
        }
      }
      if (inventory && registry) {
        try {
          const icons=new Map((await pool.query(iconsSQL)).rows.map(s=>[s.code,s]));
          if (!rows.every(s=>icons.has(s.code))) throw Error();
          for (const row of rows) Object.assign(row,icons.get(row.code));
          registry.inventory=true;
          registry.profiles=profiles;
          if(systemPP)registry.systemPP=true;
        } catch (error) {
          logFailure("inventory_read",error,started);
          registry.inventory=false;
        }
      }
      return res.json({ systems: rows, canManageSystems: writable, registry });
    } catch (error) {
      if (stage === "mapping_save" || stage === "preventive_save" || stage === "breakdown_save") {
        if(error.code==="P6303")return res.status(400).json({error:"executionDate"});
        if(error.code==="P6304")return res.status(409).json({error:"cycleChanged"});
        if(error.code==="P6410")return res.status(400).json({error:"workWindow"});
        if(error.code==="P6411")return res.status(409).json({error:"workOverlap"});
        if(error.code==="P6412")return res.status(409).json({error:"workBusy"});
        const reason = {P6403:"reopen",P6401:"breakdown",P6402:"transition",P6301:"visit",P6302:"incomplete",P6201:"planned",P5201:"stale",P5301:"unapproved",P5401:"children",P5402:"parent",P5403:"linked","23503":"in_use",
          "23505":error.constraint==="assets_serial_uq"?"serial":"duplicate"}[error.code];
        if (reason) return res.status(409).json({error:reason});
        if (["22023","23514","23502"].includes(error.code)) return res.status(400).json({error:"Invalid fields"});
      }
      if (stage === "system_save") {
        if (error.code === "23505" && error.constraint === "systems_name_uq") return res.status(409).json({error:"duplicate"});
        if (error.code === "P5201") return res.status(409).json({error:"stale"});
        if (error.code === "22023") return res.status(400).json({error:"Invalid fields"});
      }
      logFailure(stage, error, started);
      return res.status(503).json({ error: "Utilities unavailable" });
    }
  }
  app.delete("/api/utilities/session", async (req, res) => {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1];
    if(durable){
      try { await durable.logout(req,res,token); }
      catch(error){ logFailure("session_logout",error,Date.now());return res.sendStatus(503); }
    }
    sessions.delete(token);
    res.status(204).end();
  });
  return {
    revokeUser(id){
      for(const [token,session] of sessions)if(Number(session.id)===id)sessions.delete(token);
    },
    issue(id,role,req,res,db) {
      if(!eligible(role))return durable?durable.endPrevious(req,res).catch(error=>{
        logFailure("session_switch",error,Date.now());
        return null;
      }):null;
      const now = Date.now();
      for (const [key, value] of sessions) if (value.expiry <= now) sessions.delete(key);
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString("hex");
      const data={
        utilitiesToken:token,
        ...(dashboard&&eligible(role)?{dashboardPreview:true}:{}),
        ...(role==="planner"&&plannerWrites?{utilitiesPlannerTasks:true}:
          role==="technician"&&technicianDone?{utilitiesTechnicianDone:true}:role!=="admin"?{utilitiesReadOnly:true}:{}),
        ...(unified?{unifiedTasks:true,unifiedDefault:defaultRoles.has(role)}:{})
      };
      if(durable)return durable.start(req,res,id,role,token,db)
        .then(()=>({...data,utilitiesPersistent:true}))
        .catch(error=>{
          if(db)throw error;
          logFailure("session_start",error,now);
          return {utilitiesSessionUnavailable:true};
        });
      sessions.set(token, { id, role, expiry: now + TTL });
      return data;
    }
  };
}
