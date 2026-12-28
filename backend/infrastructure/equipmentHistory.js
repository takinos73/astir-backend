// The reader resolves the mapping. Never accept a Production ID from a browser.
// Only the shared PM carries this migration marker. Regular plan creation
// accepts title/minutes only. Neither receiver inherits the group history.
const historyLinks=`(SELECT * FROM infrastructure.utility_history_links
 UNION ALL
 SELECT system_code,code,revision,28,'0000','ΑΕΡΟΦΥΛΑΚΙΑ'
 FROM infrastructure.utility_preventive
 WHERE system_code='U-SYS-001' AND code LIKE 'U-Z-%' AND kind='PM'
 AND steps @> '[{"legacy_group":28,"production_task_id":2507}]'::jsonb) links`;
export const linkSQL=`SELECT production_id,serial_number,production_model,revision
 FROM ${historyLinks} WHERE system_code=$1 AND code=$2
 AND current_user='astir_utilities_reader' AND session_user=current_user`;

export const productionHistorySQL=`
 WITH target AS (
   SELECT a.id FROM public.assets a WHERE a.id=$1 AND btrim(a.serial_number::text)=$2
    AND btrim(a.model)=$3 AND CASE WHEN $2='0000' THEN
      a.id=28 AND NOT a.active AND a.model='ΑΕΡΟΦΥΛΑΚΙΑ' AND EXISTS
       (SELECT FROM public.lines WHERE id=a.line_id AND upper(btrim(name))='AIR STATION')
    ELSE NOT EXISTS(SELECT FROM public.assets other
      WHERE other.id<>a.id AND upper(btrim(other.serial_number::text))=upper($2)) END
 ), work AS (
   SELECT e.id,e.executed_at AS at,t.task AS title,t.section,t.unit,t.id AS task_id,
     e.duration_minutes AS minutes,e.executed_by AS technician,t.breakdown_id,
     t.scheduled_maintenance_id,t.frequency_hours,
     (SELECT max(x.visit_id) FROM public.preventive_package_visit_tasks x WHERE x.task_id=t.id) AS visit_id
   FROM public.task_executions e JOIN target a ON e.asset_id=a.id
   LEFT JOIN public.maintenance_tasks t ON t.id=e.task_id AND t.asset_id=a.id
 ), faults AS (
   SELECT b.id,b.title,b.status,b.started_at AS at,b.closed_at,
     coalesce(b.verified_down_seconds,(SELECT sum(greatest(extract(epoch FROM
       (least(coalesce(h.ended_at,now()),coalesce(b.closed_at,now()))-h.started_at)),0))
       FROM public.breakdown_state_history h WHERE h.breakdown_id=b.id AND h.state='DOWN'),0) AS seconds
   FROM public.breakdowns b JOIN target a ON b.asset_id=a.id
 ), visits AS (
   SELECT v.id,p.id AS package_id,coalesce(v.definition_snapshot->>'title',p.title) AS title,
      v.cycle_due_date::text AS due,v.closed_at AS at,
      (SELECT count(*) FROM public.preventive_package_visit_tasks x WHERE x.visit_id=v.id) AS steps,
      (SELECT count(*) FROM public.attachments f WHERE f.entity_type='PREVENTIVE_VISIT' AND f.entity_id=v.id) AS files
   FROM public.preventive_package_assignments pa JOIN target a ON pa.asset_id=a.id
   JOIN public.preventive_package_visits v ON v.assignment_id=pa.id
   JOIN public.preventive_packages p ON p.id=pa.package_id WHERE v.closed_at IS NOT NULL
 )
 SELECT id,(SELECT json_agg(work ORDER BY at DESC,id DESC) FROM work) AS work,
  (SELECT json_agg(faults ORDER BY at DESC,id DESC) FROM faults) AS faults,
  (SELECT json_agg(visits ORDER BY at DESC,id DESC) FROM visits) AS visits FROM target`;

export const utilityHistorySQL=`
 WITH visits AS (
  SELECT * FROM infrastructure.utility_visits WHERE system_code=$1 AND code=$2 AND id IS NOT NULL AND closed_at IS NOT NULL
 ), faults AS (
  SELECT * FROM infrastructure.utility_breakdowns WHERE system_code=$1 AND code=$2 AND deleted IS NULL AND id IS NOT NULL
 ), work AS (
  SELECT 'U-WO-'||lpad(wo::text,greatest(4,length(wo::text)),'0') AS ref,title,finished_at AS at,actual AS minutes,performed_name AS technician,'Planned' AS kind
    FROM infrastructure.utility_planned WHERE system_code=$1 AND code=$2 AND finished_at IS NOT NULL
  UNION ALL
  SELECT 'U-'||kind||'-'||number,step->>'title',(step->'log'->>'at')::timestamptz,
    (step->'log'->>'minutes')::int,step->'log'->>'name',kind
    FROM visits CROSS JOIN LATERAL jsonb_array_elements(steps) step
  UNION ALL
  SELECT 'U-BD-'||number,t->>'title',coalesce(t->'done'->>'workEnd',t->'done'->>'at')::timestamptz,
    (t->'done'->>'minutes')::int,t->>'name','BD'
    FROM faults CROSS JOIN LATERAL jsonb_array_elements(tasks) t WHERE t ? 'done' AND NOT t ? 'deleted'
 )
 SELECT (SELECT json_agg(work) FROM work) AS work,
  (SELECT json_agg(json_build_object('id',number,'title',title,'at',started_at,'status',state,'closed_at',closed_at)) FROM faults) AS faults,
  (SELECT json_agg(json_build_object('id',cycle,'package_id',number,'title',title,'due',due,'at',closed_at,
    'steps',jsonb_array_length(steps))) FROM visits WHERE kind='PP') AS visits
 FROM ${historyLinks} WHERE system_code=$1 AND code=$2 AND revision=$3 AND production_id=$4`;

// Match the existing Asset View: start-to-start, start-to-close and effective downtime.
export function reliability(faults=[],now=Date.now()){
 const starts=[],repairs=[],gaps=[];
 let down=0;
 for(const b of faults){
   const start=Date.parse(b.at),end=Date.parse(b.closed_at);
   if(!Number.isFinite(start))continue;
   starts.push(start);
   if(b.status==="CLOSED"&&end>=start)repairs.push(end-start);
   if(start<=now&&start>=now-30*86400000)down+=Math.max(0,Number(b.seconds)||0);
 }
 starts.sort((a,b)=>a-b);
 for(let i=1;i<starts.length;i++)if(starts[i]>starts[i-1])gaps.push(starts[i]-starts[i-1]);
 const mean=values=>values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length/60000):null;
 return {mtbf:mean(gaps),mttr:mean(repairs),down:Math.round(down/60)};
}
