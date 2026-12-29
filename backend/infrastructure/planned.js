import { revision } from "./mapping.js";

export const plannedSQL = `
 WITH orders AS MATERIALIZED (
   SELECT * FROM infrastructure.utility_planned
   WHERE system_code=$1 AND code=$2 AND current_user='astir_utilities_reader' AND session_user=current_user
 ), page AS (
   SELECT * FROM orders WHERE id IS NOT NULL AND (finished_at IS NOT NULL)=$3::boolean
   ORDER BY finished_at DESC, due, wo LIMIT 20 OFFSET $4
 )
 SELECT revision, count(id) FILTER (WHERE finished_at IS NULL)::int AS open,
   count(finished_at)::int AS done,
   count(*) FILTER (WHERE finished_at IS NULL AND due < to_char(now() AT TIME ZONE 'Europe/Athens','YYYY-MM-DD'))::int AS overdue,
   to_char(now() AT TIME ZONE 'Europe/Athens','YYYY-MM-DD') AS today,
   coalesce(sum(minutes) FILTER (WHERE finished_at IS NULL),0)::int AS estimate,
   (SELECT coalesce(json_agg(page ORDER BY finished_at DESC,due,wo),'[]') FROM page) AS jobs
 FROM orders GROUP BY revision`;
export const savePlannedSQL="SELECT infrastructure.save_planned($1,$2,$3::jsonb,$4) AS wo";

const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const duration=n=>positive(n)&&n<=99999;
const note=s=>typeof s==="string"&&s.length<=1500&&!s.includes("\0");
const date=s=>typeof s==="string"&&/^(19\d\d|[2-9]\d{3})-\d\d-\d\d$/.test(s)&&
  Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;

export function validExecution(value){
  return typeof value==="string"&&value>="1900-01-01"&&Date.parse(value)<=Date.now()&&
    new Date(value).toISOString()===value;
}

export function validOrder(p){
  if(!p||!revision(p.revision)||typeof p.id!=="string"||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(p.id))return false;
  const keys=["op","revision","id"];
  if(p.op!=="CREATE"){
    if(!positive(p.version))return false;
    keys.push("version");
  }
  if(p.op==="CREATE"||p.op==="EDIT"){
    keys.push("title","notes","due","minutes","person");
    if(!note(p.title)||!p.title.trim()||p.title.length>160||!date(p.due)||!duration(p.minutes)||
       !note(p.notes)||!(p.person===null||positive(p.person)))return false;
  }else if(p.op==="DONE"){
    if(Object.hasOwn(p,"executedAt")){
      if(!validExecution(p.executedAt))return false;
      keys.push("executedAt");
    }
    keys.push("person","actual","comment");
    if(!positive(p.person)||!duration(p.actual)||!note(p.comment))return false;
  }else if(p.op!=="UNDO")return false;
  return Object.keys(p).every(k=>keys.includes(k));
}

// Read only names and IDs from the existing roster. Never accept names from clients.
export async function roster(pool,session,id=null){
  const {rows}=await pool.query({
    text:`SELECT id::int AS id,name FROM public.technicians WHERE active IS TRUE
      AND ($1::int IS NULL OR id=$1)
      AND (lower(trim(role::text))='technician'
        OR (lower(trim(role::text)) IN ('planner','supervisor')
          AND ($2::text='admin' OR ($2='planner' AND id=$3::int))))
      ORDER BY name,id`,
    values:[id,session.role,session.id],query_timeout:3500
  });
  return rows;
}
