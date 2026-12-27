import {revision} from "./mapping.js";

export const saveBreakdownSQL="SELECT infrastructure.save_breakdown($1,$2,$3::jsonb,$4) AS number";
export const breakdownSQL=`
 WITH records AS MATERIALIZED (
  SELECT v.*,to_jsonb(v) ? 'deleted' AS recovery,
    nullif(to_jsonb(v)->'deleted','null'::jsonb) AS deletion
  FROM infrastructure.utility_breakdowns v WHERE system_code=$1 AND code=$2
   AND current_user='astir_utilities_reader' AND session_user=current_user
 ), page AS (
  SELECT id,number,title,description,target_label,started_at,episode_start,closed_at,state,version,tasks,episodes,verification,deletion
  FROM records WHERE id IS NOT NULL AND $3=CASE WHEN deletion IS NOT NULL THEN 'deleted'
    WHEN state='CLOSED' THEN 'history' ELSE 'active' END ORDER BY number DESC LIMIT 10 OFFSET $4
 )
 SELECT revision,bool_and(recovery) AS recovery,
  count(*) FILTER(WHERE deletion IS NULL AND state<>'CLOSED')::int AS active,
  count(closed_at) FILTER(WHERE deletion IS NULL)::int AS history,count(deletion)::int AS deleted,
  (SELECT coalesce(json_agg(page ORDER BY number DESC),'[]') FROM page) AS rows
 FROM records GROUP BY revision`;

const validTime=t=>typeof t==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t)
  &&Number.isFinite(Date.parse(t))&&new Date(t).toISOString()===t;
const text=(s,n,min=1)=>typeof s==="string"&&s.trim().length>=min&&s.length<=n&&!s.includes("\0");
const exact=(obj,keys)=>Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
function interval(i){
  if(!i||!validTime(i.start)||!validTime(i.end)||i.start>=i.end)return false;
  const keys=["kind","start","end"];
  return i.kind==="LINE"?exact(i,[...keys,"line"])&&text(i.line,60):
    ["DOWN","SUPPLY"].includes(i.kind)&&exact(i,keys);
}

export function validBreakdown(p){
  if(!p||!revision(p.revision)||typeof p.id!=="string"||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(p.id))return false;
  const keys=["revision","op","id"];
  if(p.op==="CREATE")return exact(p,[...keys,"at","title","description"])&&validTime(p.at)
    &&text(p.title,120)&&text(p.description,1000,0);
  if(!positive(p.version))return false;
  keys.push("version");
  switch(p.op){
    case "DELETE_TASK":case "RECOVER_TASK":
    case "DELETE_BD":case "RECOVER_BD":
      if(p.op.endsWith("_TASK")){
        if(!Number.isInteger(p.index)||p.index<0||p.index>=2147483647)return false;
        keys.push("index");
      }
      return exact(p,[...keys,"note","confirm"])&&text(p.note,1000)&&
        typeof p.confirm==="string"&&/^U-BD-[0-9]{4,19}$/.test(p.confirm);
    case "START":case "CLOSE":return exact(p,keys);
    case "ASSIGN":return exact(p,[...keys,"title","person"])&&text(p.title,120)&&positive(p.person);
    case "DONE":case "HISTORY_TASK":{
      const {workStart,workEnd}=p;
      if(!validTime(workStart)||!validTime(workEnd)||!text(p.note,1000))return false;
      const minutes=(Date.parse(workEnd)-Date.parse(workStart))/60000;
      if(!positive(minutes)||minutes>9999)return false;
      keys.push("workStart","workEnd","note");
      if(p.op==="DONE")return exact(p,[...keys,"index"])&&Number.isInteger(p.index)&&positive(p.index+1);
      return exact(p,[...keys,"episode","title","person"])&&Number.isInteger(p.episode)&&
        positive(p.episode+1)&&text(p.title,120)&&positive(p.person);
    }
    case "REOPEN":case "VERIFY":return exact(p,[...keys,"note"])&&text(p.note,1000);
    case "RESTORE":return exact(p,[...keys,"note","at","reviewed","impact"])&&validTime(p.at)&&
      text(p.note,1000)&&p.reviewed===true&&Array.isArray(p.impact)&&p.impact.length<=100&&p.impact.every(interval);
    default:return false;
  }
}

// Merge overlaps per stream, then separately across all affected lines.
function minutes(rows){
  let end=0,total=0;
  for(const r of rows.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))){
    const until=Date.parse(r.end);
    total+=Math.max(0,until-Math.max(end,Date.parse(r.start)));
    end=Math.max(end,until);
  }
  return total/60000;
}
export function impactTotals(b){
  if(b.deletion||!["RESTORED","CLOSED"].includes(b.state))return null;
  const intervals=b.episodes.flatMap(e=>e.impact);
  const of=kind=>intervals.filter(i=>i.kind===kind);
  const lines=of("LINE"),groups=new Map();
  for(const i of lines){
    const key=i.line.trim().toUpperCase();
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(i);
  }
  return {down:minutes(of("DOWN")),supply:minutes(of("SUPPLY")),unique:minutes(lines),
    lineMinutes:[...groups.values()].reduce((sum,list)=>sum+minutes(list),0)};
}
