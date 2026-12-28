import {validExecution} from "./planned.js";
import {revision} from "./mapping.js";

export const savePreventiveSQL="SELECT infrastructure.save_preventive($1,$2,$3::jsonb,$4) AS number";
export const preventiveSQL=`
 WITH plans AS MATERIALIZED (
  SELECT * FROM infrastructure.utility_preventive WHERE system_code=$1 AND code=$2
   AND current_user='astir_utilities_reader' AND session_user=current_user
 ), page AS (
  SELECT id,number,kind,title,months,version,cycle,steps,due,next_due,NULL::timestamptz AS closed_at,NULL::text AS target_label,
    (to_jsonb(p)->>'frequency_hours')::int AS frequency_hours
   FROM plans p WHERE kind=$3
  UNION ALL
  SELECT id,number,kind,title,months,
    (SELECT p.version FROM plans p WHERE p.id=v.id AND p.cycle=v.cycle+1
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(p.steps) x WHERE x ? 'log')
      AND EXISTS(SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
        AND proname='save_preventive' AND prosrc LIKE '%REOPEN%')),cycle,steps,due,next_due,closed_at,target_label,
    (to_jsonb(v)->>'frequency_hours')::int
   FROM infrastructure.utility_visits v WHERE system_code=$1 AND code=$2 AND $3='history'
  ORDER BY closed_at DESC,due,number,cycle LIMIT 10 OFFSET $4
 )
 SELECT revision,to_char(now() AT TIME ZONE 'Europe/Athens','YYYY-MM-DD') AS today,
  EXISTS(SELECT FROM pg_attribute WHERE attrelid='infrastructure.preventive_visits'::regclass
    AND attname='completion_day' AND NOT attisdropped) AS "ppFromCompletion",
  EXISTS(SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
    AND proname='save_preventive' AND prosrc LIKE '%ASSIGN%') AS "canAssign",
  EXISTS(SELECT FROM pg_attribute WHERE attrelid='infrastructure.utility_preventive'::regclass
    AND attname='frequency_hours' AND NOT attisdropped) AS "supportsHours",
  count(*) FILTER(WHERE kind='PP')::int AS "PP",count(*) FILTER(WHERE kind='PM')::int AS "PM",
  (SELECT count(*)::int FROM infrastructure.utility_visits WHERE system_code=$1 AND code=$2) AS history,
  (SELECT coalesce(json_agg(page ORDER BY closed_at DESC,due,number,cycle),'[]') FROM page) AS rows
 FROM plans GROUP BY revision`;

const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const minutes=n=>positive(n)&&n<=9999;
const title=s=>typeof s==="string"&&s.trim().length>0&&s.length<=120&&!s.includes("\0");
const exact=(obj,keys)=>Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
export function validPreventive(p){
 if(!p||!revision(p.revision)||typeof p.id!=="string"||
   !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(p.id))return false;
 const keys=["op","id","revision"];
 if(p.op==="CREATE"){
   const unit=Object.hasOwn(p,"frequency_hours")?"frequency_hours":"months";
   return exact(p,[...keys,"kind","title",unit,"due","steps"])&&title(p.title)&&
    positive(p[unit])&&(unit!=="months"||p.months<=120)&&typeof p.due==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(p.due)&&
    p.due>="1900-01-01"&&p.due<="9900-12-31"&&Number.isFinite(Date.parse(p.due))&&
    new Date(p.due).toISOString().slice(0,10)===p.due&&Array.isArray(p.steps)&&p.steps.length>0&&
    (p.kind==="PP"||(p.kind==="PM"&&p.steps.length===1&&p.steps[0]?.title===p.title))&&
    p.steps.every(s=>s&&exact(s,["title","minutes"])&&title(s.title)&&minutes(s.minutes));
 }
 if(!positive(p.version))return false;
 keys.push("version");
 if(p.op==="REOPEN")return exact(p,[...keys,"kind","cycle","reason"])&&positive(p.cycle)&&
   ["PM","PP"].includes(p.kind)&&typeof p.reason==="string"&&p.reason.trim().length>=3&&p.reason.length<=500&&!p.reason.includes("\0");
 if(p.op==="DONE"&&Object.hasOwn(p,"executedAt")){
   if(!validExecution(p.executedAt))return false;
   keys.push("executedAt");
 }
 if(p.op==="CLOSE")return exact(p,keys);
 if(p.op==="ASSIGN")return exact(p,[...keys,"index","person"])&&Number.isInteger(p.index)&&
   p.index>=-1&&p.index<2147483647&&(p.person===null||positive(p.person));
 if(!Number.isSafeInteger(p.index)||p.index<0||p.index>=2147483647)return false;
 keys.push("index");
 if(p.op==="UNDO")return exact(p,keys);
 return p.op==="DONE"&&exact(p,[...keys,"person","actual","note"])&&positive(p.person)&&
   minutes(p.actual)&&typeof p.note==="string"&&p.note.length<=500&&!p.note.includes("\0");
}
