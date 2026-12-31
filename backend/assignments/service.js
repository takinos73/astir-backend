// Phase 8.1. Only called after session and active account validation.
// Store dispatcher decisions independently of task execution and PP undo snapshots.
import {roster,savePlannedSQL} from "../infrastructure/planned.js";
import {savePreventiveSQL} from "../infrastructure/preventive.js";

const conflict=()=>{throw Object.assign(Error("Refresh assignments"),{code:"P5201"})};
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const keySQL=`CASE WHEN l.task_id IS NULL THEN 'task:'||t.id
 ELSE 'pp:'||v.assignment_id||':'||l.task_order END`;
// Do not carry a PP assignment to a replacement step in the same position.
const signatureSQL=`CASE WHEN l.task_id IS NULL THEN jsonb_build_array(t.asset_id)
 ELSE jsonb_build_array(t.asset_id,t.task,t.section,t.unit,t.duration_min) END`;
const productionSQL=`
 SELECT t.id::text AS id,l.visit_id::text AS visit, ${keySQL} AS work_key,
   ${signatureSQL} AS signature,t.xmin::text||':'||coalesce(e.seq,0)::text AS version,
   CASE WHEN e.signature=${signatureSQL} THEN e.assignee END AS person,
   CASE WHEN e.signature=${signatureSQL} THEN coalesce(u.name,e.assigned_name) END AS name
 FROM public.maintenance_tasks t JOIN public.assets a ON a.id=t.asset_id AND a.active
 LEFT JOIN public.preventive_package_visit_tasks l ON l.task_id=t.id
 LEFT JOIN public.preventive_package_visits v ON v.id=l.visit_id
 LEFT JOIN LATERAL (
    SELECT * FROM cmms_work.assignment_events WHERE work_key=${keySQL} ORDER BY seq DESC LIMIT 1
 ) e ON true LEFT JOIN public.technicians u ON u.id=e.assignee
 WHERE t.status IN ('Planned','Overdue') AND t.deleted_at IS NULL
 AND (l.task_id IS NULL OR (v.closed_at IS NULL AND v.assignment_id IS NOT NULL AND l.task_order IS NOT NULL))`;

const utilitySQL=systems=>`
 SELECT 'Planned' AS kind,id,wo AS number,system_code,code,revision,version,
   0 AS idx,title,minutes,assignee AS person,assigned_name AS name,due,notes
 FROM infrastructure.utility_planned WHERE id IS NOT NULL AND finished_at IS NULL
 UNION ALL
 SELECT kind,id,number,system_code,code,revision,version,(ord-1)::int,
   step->>'title',(step->>'minutes')::int,(step->>'assignee')::int,step->>'assigned_name',NULL,NULL
 FROM infrastructure.utility_preventive CROSS JOIN LATERAL jsonb_array_elements(steps) WITH ORDINALITY AS x(step,ord)
 WHERE id IS NOT NULL AND NOT (step ? 'log') ${systems?"":"AND code<>system_code"}
 UNION ALL
 SELECT 'BD',id,number,system_code,code,revision,version,(ord-1)::int,
   step->>'title',NULL,(step->>'person')::int,step->>'name',NULL,NULL
 FROM infrastructure.utility_breakdowns CROSS JOIN LATERAL jsonb_array_elements(tasks) WITH ORDINALITY AS x(step,ord)
 WHERE deleted IS NULL AND NOT (step ?| ARRAY['done','deleted'])`;

function utilityRows(rows){
 return rows.map(r=>({...r,key:r.kind+":"+r.number+":"+r.idx,stamp:r.id+":"+r.revision+":"+r.version}));
}
export async function assignmentSnapshot(identity,reader,session,manage,systems){
 const [{rows},util,people]=await Promise.all([
   identity.query(productionSQL),reader.query(utilitySQL(systems)),manage?roster(identity,session):[]
 ]);
 return {me:Number(session.id),manage,people,
   production:rows.map(({id,person,name,version})=>({key:id,person,name,stamp:version})),
   utilities:utilityRows(util.rows).map(({key,stamp,person,name,title,minutes,kind,number,idx})=>
     ({key,stamp,person,name,title,minutes,kind,number,idx}))};
}

async function transaction(pool,current,work){
 const db=await pool.connect();
 let discard=false;
 try{
   await db.query("BEGIN");
   await db.query("SET LOCAL lock_timeout='2s'");
   await db.query("SET LOCAL statement_timeout='5s'");
   const receipt=await work(db);
   if(!await current())throw Object.assign(Error("Expired"),{code:"42501"});
   await db.query("COMMIT");
   return receipt;
 }catch(error){
   try{await db.query("ROLLBACK")}catch{discard=true}
   throw error;
 }finally{db.release(discard)}
}

async function productionBatch(db,items,actor){
 const ids=items.map(x=>Number(x.key));
 if(!ids.every(positive))conflict();
 // Lock only the selected open tasks, then take a fresh snapshot after any competing batch.
 const locked=await db.query(`SELECT t.id FROM public.maintenance_tasks t
    JOIN public.assets a ON a.id=t.asset_id AND a.active
    WHERE t.id=ANY($1::int[]) AND t.deleted_at IS NULL AND t.status IN ('Planned','Overdue')
    ORDER BY t.id FOR UPDATE OF t FOR SHARE OF a`,[ids]);
 if(locked.rows.length!==ids.length)conflict();
 const {rows}=await db.query(productionSQL+" AND t.id=ANY($1::int[])",[ids]);
 if(rows.length!==items.length||new Set(rows.map(r=>r.work_key)).size!==rows.length)conflict();
 const records=items.map(item=>{
   const r=rows.find(row=>row.id===item.key);
   if(!r||r.version!==item.stamp)conflict();
   return {...r,target:item.person,target_name:item.name};
 }).filter(row=>row.person!==row.target);
 if(!records.length)return [];
 const result=await db.query(`INSERT INTO cmms_work.assignment_events
   (work_key,signature,task_id,visit_id,previous_id,assignee,assigned_name,actor_id)
   SELECT work_key,signature,id,visit,person,target,target_name,$2 FROM jsonb_to_recordset($1::jsonb)
   AS r(work_key text,signature jsonb,id bigint,visit bigint,person integer,target integer,target_name text)
   RETURNING task_id::text AS key,previous_id AS person,seq::text`,
   [JSON.stringify(records),actor]);
 return result.rows.map(({key,person,seq})=>({key,person,
   stamp:records.find(r=>r.id===key).version.split(":")[0]+":"+seq}));
}

async function utilityBatch(db,rows,items,actor){
 const offsets=new Map();
 const changed=[];
 for(const item of [...items].sort((a,b)=>a.key.localeCompare(b.key))){
   const {person,name}=item;
   const r=rows.get(item.key);
   // BD ASSIGN creates a restoration task. Never call it to edit an existing task.
   if(!r||r.stamp!==item.stamp||r.kind==="BD")conflict();
   if(r.person===person)continue;
   const offset=offsets.get(r.id)||0;
   const planned=r.kind==="Planned";
   const payload={id:r.id,revision:r.revision,version:Number(r.version)+offset,person,name,
     ...(planned?{op:"EDIT",title:r.title,due:r.due,minutes:r.minutes,notes:r.notes}:{op:"ASSIGN",index:r.idx})};
   const result=await db.query(planned?savePlannedSQL:savePreventiveSQL,
     [r.system_code,r.code,payload,"technician:"+actor]);
   if(!result.rows[0]?.[planned?"wo":"number"])conflict();
   offsets.set(r.id,offset+1);
   changed.push(r);
 }
 return changed.map(r=>({key:r.key,person:r.person,stamp:r.id+":"+r.revision+":"+(Number(r.version)+offsets.get(r.id))}));
}

export async function assignBatch({identity,getReader,getWriter,session,current,systems,body}){
 const {source,items,person}=body||{};
 if(!["Production","Utilities"].includes(source)||
    !Array.isArray(items)||!items.length||items.length>100||
    !items.every(x=>typeof x?.key==="string"&&x.key.length<=80&&typeof x.stamp==="string"&&x.stamp.length<=100)||
    new Set(items.map(x=>x.key)).size!==items.length)return 400;
 const allowed=new Map((await roster(identity,session)).map(p=>[p.id,p.name]));
 const batch=items.map(({key,stamp,person:previous})=>{
   const id=person===undefined?previous:person;
   return {key,stamp,person:id,name:id===null?null:allowed.get(id)};
 });
 if(batch.some(x=>x.person!==null&&(!positive(x.person)||!x.name)))return 400;
 if(source==="Production"){
   return transaction(identity,current,db=>productionBatch(db,batch,session.id));
 }else{
   const {rows}=await (await getReader()).query(utilitySQL(systems));
   const records=new Map(utilityRows(rows).map(r=>[r.key,r]));
   return transaction(await getWriter(),current,db=>utilityBatch(db,records,batch,session.id));
 }
}
