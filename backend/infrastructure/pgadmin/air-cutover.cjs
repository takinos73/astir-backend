// One reviewed batch. Match every task, date, time (including fractional
// seconds), duration, link and impact. Never apply a general time tolerance.
module.exports=({previous,bundle,output})=>{
 const jobs=require('./air-schedule.json');
 if(jobs.length!==33||new Set(jobs.map(x=>x.id)).size!==33)throw Error('Unexpected air inventory');
 const ids=jobs.map(x=>x.id).join(',');
 const assets="1,2,27,33";
 const mapping=`(VALUES (1,'2029','U-M-002','CSD 125(T) SFC'),(2,'3015','U-M-003','CSDX 137'),
 (27,'1019/9.5363.40010','U-M-004','KAESER TH-371-FE (ΞΗΡΑΝΤΗΣ )'),(33,'ITJ669439','U-M-005','ATLAS SCOPCO FX21')) e(pid,sn,code,model)`;
 const source=`WITH expected AS (
 SELECT * FROM jsonb_to_recordset($data$${JSON.stringify(jobs,null,0)}$data$::jsonb)
 AS x(pid int,id int,task text,due timestamp,start timestamp,hours int,minutes int,
   visit int,step int,assignment int,package int,months int)
 ), checked AS (
 SELECT e.*,t.section,t.unit,t.impact,coalesce(v.definition_snapshot->>'title',p.title) AS label,
   t.status='Planned' AND t.deleted_at IS NULL AND t.task=e.task AND t.asset_id=e.pid
   AND t.breakdown_id IS NULL AND t.scheduled_maintenance_id IS NULL
   AND t.duration_min=e.minutes AND t.frequency_hours IS NOT DISTINCT FROM e.hours
   AND (t.due_date AT TIME ZONE 'Europe/Athens')=e.due
   AND (t.planned_start_at AT TIME ZONE 'Europe/Athens') IS NOT DISTINCT FROM e.start
   AND nullif(btrim(t.notes),'') IS NULL
   AND t.impact::text=CASE WHEN e.id IN (2405,1860) THEN 'quality' ELSE 'normal' END
   AND NOT EXISTS(SELECT FROM public.attachments f WHERE (f.entity_type='TASK' AND f.entity_id=t.id)
       OR (f.entity_type='PREVENTIVE_VISIT' AND f.entity_id=v.id))
   AND NOT EXISTS(SELECT FROM public.preventive_rule_attachment_links r WHERE r.task_id=t.id)
   AND CASE WHEN e.visit IS NULL THEN x.task_id IS NULL ELSE
    x.visit_id=e.visit AND x.task_order=e.step AND a.id=e.assignment AND a.asset_id=e.pid
    AND v.closed_at IS NULL AND a.next_due_date=v.cycle_due_date AND v.cycle_due_date=e.due::date
    AND p.id=e.package AND p.archived_at IS NULL AND p.interval_months=e.months
    AND coalesce((v.definition_snapshot->>'interval_months')::int,p.interval_months)=e.months
    AND length(btrim(coalesce(v.definition_snapshot->>'title',p.title))) BETWEEN 1 AND 120
    AND NOT EXISTS(SELECT FROM public.task_executions z WHERE z.task_id=e.id)
    AND CASE WHEN e.package=17 THEN
      jsonb_array_length(p.tasks)=6 AND jsonb_array_length(v.definition_snapshot->'tasks')=6
      AND p.tasks=jsonb_set(v.definition_snapshot->'tasks','{0}',
        (v.definition_snapshot->'tasks'->0)||jsonb_build_object('task','Αντικατάσταση φίλτρου διαχωριστή',
         'section','Διαχωριστής','unit','Φίλτρο διαχωριστή'))
      AND (e.id<>2463 OR (t.section IS NULL AND t.unit IS NULL))
    ELSE p.tasks IS NOT DISTINCT FROM v.definition_snapshot->'tasks' END END AS ok
 FROM expected e LEFT JOIN public.maintenance_tasks t ON t.id=e.id
 LEFT JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 LEFT JOIN public.preventive_package_visits v ON v.id=x.visit_id
 LEFT JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
 LEFT JOIN public.preventive_packages p ON p.id=a.package_id
 ), plans AS (
 SELECT pid,coalesce('PP-'||visit,'PM-'||id) AS source_key,
   CASE WHEN visit IS NULL THEN 'PM' ELSE 'PP' END AS kind,
   coalesce(label,task) AS title,due::date AS due,hours,months,bool_and(ok IS TRUE) AS valid,
   jsonb_agg(jsonb_build_object('title',task,'minutes',minutes,'unit',unit,'section',section,'impact',impact,
     'start',start::time,'end',due::time,'production_task_id',id,'production_visit_id',visit)
     ||CASE WHEN id=2463 THEN jsonb_build_object('next_template',jsonb_build_object(
       'title','Αντικατάσταση φίλτρου διαχωριστή','section','Διαχωριστής','unit','Φίλτρο διαχωριστή'))
      ELSE '{}'::jsonb END ORDER BY step) AS steps
 FROM checked GROUP BY pid,source_key,kind,coalesce(label,task),due::date,hours,months
 )
 SELECT jsonb_agg(to_jsonb(q) ORDER BY pid,source_key) INTO batch FROM plans q
 HAVING count(*)=18 AND bool_and(valid) AND sum(jsonb_array_length(steps))=33;`;
 const start=`DO $air$
 DECLARE
  zone_before text:=current_setting('TimeZone');
  batch jsonb; original jsonb; saved jsonb; links jsonb; receipt jsonb;
  n int;
 BEGIN
  SET LOCAL TIME ZONE 'UTC';
  SET LOCAL ROLE astircmms_user;
  PERFORM 1 FROM public.assets WHERE id IN (${assets}) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.preventive_package_assignments WHERE asset_id IN (${assets}) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.preventive_packages WHERE id IN (15,17,18,19) ORDER BY id FOR SHARE NOWAIT;
  PERFORM 1 FROM public.preventive_package_visits WHERE id IN (9,13,16,17) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.preventive_package_visit_tasks WHERE visit_id IN (9,13,16,17) FOR SHARE NOWAIT;
  PERFORM 1 FROM public.maintenance_tasks WHERE asset_id IN (${assets}) ORDER BY id FOR UPDATE NOWAIT;
  IF (SELECT count(*) FROM ${mapping} JOIN public.assets a ON a.id=e.pid
    JOIN public.lines l ON l.id=a.line_id WHERE a.active AND upper(btrim(l.name))='AIR STATION'
    AND btrim(a.serial_number::text)=e.sn AND btrim(a.model)=e.model
    AND (SELECT count(*) FROM public.assets WHERE upper(btrim(serial_number::text))=e.sn)=1)<>4
   OR EXISTS(SELECT FROM public.breakdowns WHERE asset_id IN (${assets}) AND status IS DISTINCT FROM 'CLOSED')
   OR EXISTS(SELECT FROM public.scheduled_maintenance WHERE asset_id IN (${assets}) AND status IS DISTINCT FROM 'CLOSED')
   OR EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id IN (${assets}) AND deleted_at IS NULL
     AND status IS DISTINCT FROM 'Done' AND id NOT IN (${ids}))
   OR (SELECT count(*) FROM public.preventive_package_visit_tasks WHERE visit_id IN (9,13,16,17))<>19
   OR (SELECT count(*) FROM public.preventive_package_visits v JOIN public.preventive_package_assignments a
     ON a.id=v.assignment_id WHERE a.asset_id IN (${assets}) AND v.closed_at IS NULL)<>4
  THEN RAISE EXCEPTION 'AIR STATION source changed. Stop.'; END IF;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO original FROM public.maintenance_tasks t WHERE t.id IN (${ids});
  SET LOCAL ROLE astir_infra_owner;
  PERFORM 1 FROM infrastructure.production_asset_links WHERE production_id IN (${assets}) FOR UPDATE NOWAIT;
  PERFORM 1 FROM infrastructure.assets WHERE code IN ('U-M-002','U-M-003','U-M-004','U-M-005') ORDER BY id FOR UPDATE NOWAIT;
  SELECT jsonb_object_agg(e.pid::text,to_jsonb(a)) INTO links FROM ${mapping}
   JOIN infrastructure.production_asset_links m ON m.production_id=e.pid AND m.stage='STAGED'
   JOIN infrastructure.assets a ON a.id=m.equipment_id AND a.code=e.code
   JOIN infrastructure.utility_history_links h ON h.production_id=e.pid AND h.code=e.code
   JOIN infrastructure.locations l ON l.id=a.location_id
   WHERE h.system_code='U-SYS-001' AND h.serial_number=e.sn AND m.model=e.model AND l.name='Αεροστάσιο'
    AND NOT EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id=a.id)
    AND NOT EXISTS(SELECT FROM infrastructure.breakdowns WHERE asset_id=a.id AND deleted IS NULL)
   HAVING count(*)=4;
  IF links IS NULL THEN RAISE EXCEPTION 'AIR STATION target changed. Stop.'; END IF;`;
 const targets="SELECT (value->>'id')::uuid FROM jsonb_each(links)";
 const plans=`SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO saved FROM infrastructure.preventive_plans p
    WHERE p.asset_id IN (${targets});`;
 const end=`PERFORM set_config('TimeZone',zone_before,true); END $air$;`;
 const up=`${start}
  IF EXISTS(SELECT FROM infrastructure.preventive_plans WHERE asset_id IN (${targets}))
   OR EXISTS(SELECT FROM infrastructure.audit_events WHERE changes->>'batch'='AIR-093')
  THEN RAISE EXCEPTION 'Plans or previous batch found'; END IF;
  SET LOCAL ROLE astircmms_user;
  ${source}
  IF batch IS NULL THEN RAISE EXCEPTION '33 approved tasks do not match. Stop.'; END IF;
  UPDATE public.maintenance_tasks SET deleted_at=transaction_timestamp()
    WHERE id IN (${ids}) AND asset_id IN (${assets}) AND status='Planned' AND deleted_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>33 OR EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id IN (${assets})
     AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')
    OR original IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(t)||jsonb_build_object('deleted_at',NULL) ORDER BY t.id)
    FROM public.maintenance_tasks t WHERE id IN (${ids}) AND deleted_at=transaction_timestamp())
  THEN RAISE EXCEPTION 'Unexpected Production changes'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  INSERT INTO infrastructure.preventive_plans(id,asset_id,kind,title,months,frequency_hours,first_due,due,steps)
   SELECT gen_random_uuid(),(links->(p.pid::text)->>'id')::uuid,p.kind,p.title,p.months,p.hours,p.due,p.due,p.steps
    FROM jsonb_to_recordset(batch) p(pid int,kind text,title text,months int,hours int,due date,steps jsonb);
  ${plans}
  IF jsonb_array_length(saved) IS DISTINCT FROM 18 OR
   (SELECT count(DISTINCT x->>'production_task_id') FROM jsonb_array_elements(saved) p,jsonb_array_elements(p->'steps') x)<>33
  THEN RAISE EXCEPTION 'Plan count mismatch'; END IF;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   SELECT session_user::text,'preventive_plans',(p->>'id')::uuid,'CREATE',
     jsonb_build_object('batch','AIR-093','op','IMPORT','after',p) FROM jsonb_array_elements(saved) p;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   VALUES(session_user::text,'air_cutover',gen_random_uuid(),'CREATE',jsonb_build_object(
     'batch','AIR-093','source',original,'marked',transaction_timestamp(),'plans',saved,'links',links));
  RAISE NOTICE 'AIR-093 checked: 14 PM, 4 PP, 33 steps. Check final DO.';
  ${end}`;
 const down=`${start}
  SELECT changes INTO STRICT receipt FROM infrastructure.audit_events WHERE entity_type='air_cutover'
    AND action='CREATE' AND changes->>'batch'='AIR-093';
  PERFORM 1 FROM infrastructure.preventive_plans WHERE asset_id IN (${targets}) FOR UPDATE NOWAIT;
  ${plans}
  IF saved IS DISTINCT FROM receipt->'plans' OR links IS DISTINCT FROM receipt->'links'
   OR EXISTS(SELECT FROM jsonb_array_elements(original) t WHERE t->'deleted_at' IS DISTINCT FROM receipt->'marked')
   OR (SELECT jsonb_agg(t||jsonb_build_object('deleted_at',NULL) ORDER BY (t->>'id')::bigint)
       FROM jsonb_array_elements(original) t) IS DISTINCT FROM receipt->'source'
  THEN RAISE EXCEPTION 'Work, assignment or asset changed. Stop rollback.'; END IF;
  SET LOCAL ROLE astircmms_user;
  UPDATE public.maintenance_tasks SET deleted_at=NULL WHERE id IN (${ids}) AND asset_id IN (${assets});
  GET DIAGNOSTICS n=ROW_COUNT;
  ${source}
  IF n<>33 OR batch IS NULL THEN RAISE EXCEPTION 'Source changed. Stop rollback.'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  DELETE FROM infrastructure.preventive_plans WHERE asset_id IN (${targets});
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>18 THEN RAISE EXCEPTION 'Rollback count mismatch'; END IF;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   SELECT session_user::text,'preventive_plans',(p->>'id')::uuid,'ARCHIVE',
    jsonb_build_object('batch','AIR-093','op','UNDO_IMPORT','before',p) FROM jsonb_array_elements(saved) p;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   SELECT session_user::text,'air_cutover',entity_id,'RESTORE',jsonb_build_object('batch','AIR-093')
    FROM infrastructure.audit_events WHERE entity_type='air_cutover' AND action='CREATE' AND changes->>'batch'='AIR-093';
  ${end}`;
 for(const [op,sql] of [['up',up],['down',down]])output('093_air.'+op+'.sql',
  bundle(false,{title:'PROD NEW. AIR-093 '+op+' after backup. IDs 1,2,27,33 only.',rotated:true,pre:previous,after:previous,sql}));
 output('094_air_production.sql',`-- PROD NEW. Read only. Expect five OK.
WITH wanted(pid,ids) AS (VALUES
 (3,ARRAY[1371,1376,2356,2422,2423,2424,2425,2426,2498]),
 ${[1,2,27,33].map(pid=>"("+pid+",ARRAY["+jobs.filter(j=>j.pid===pid).map(j=>j.id).join(",")+"])").join(",\n ")}
), counts AS (
 SELECT w.pid,cardinality(w.ids) AS expected,
  count(*) FILTER(WHERE t.id=ANY(w.ids) AND t.deleted_at IS NOT NULL AND t.status='Planned') AS transferred,
  count(t.id) FILTER(WHERE t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done') AS pending
 FROM wanted w LEFT JOIN public.maintenance_tasks t ON t.asset_id=w.pid GROUP BY w.pid,w.ids
)
SELECT CASE WHEN expected=transferred AND pending=0 THEN 'OK' ELSE 'REVIEW' END AS flag,counts.* FROM counts ORDER BY pid;`);
 output('094_air_infrastructure.sql',`-- INFRASTRUCTURE inspector. Read only. Run before assignments or executions.
WITH wanted(pid,code,pm,pp,steps,minutes,quality) AS (VALUES
 (3,'U-M-001',4,1,9,200,0),(1,'U-M-002',4,2,14,335,0),(2,'U-M-003',4,1,10,195,0),
 (27,'U-M-004',4,1,7,270,1),(33,'U-M-005',2,0,2,22,1)
), counts AS (
 SELECT m.production_id AS pid,a.code,count(DISTINCT p.id) FILTER(WHERE p.kind='PM') AS pm,
   count(DISTINCT p.id) FILTER(WHERE p.kind='PP') AS pp,count(*) AS steps,
   sum((x->>'minutes')::int) AS minutes,count(*) FILTER(WHERE x->>'impact'='quality') AS quality,
   count(*) FILTER(WHERE x ? 'next_template') AS corrections,
   bool_and(EXISTS(SELECT FROM infrastructure.audit_events ev WHERE ev.entity_id=p.id
    AND ev.entity_type='preventive_plans' AND ev.action='CREATE' AND ev.changes->>'batch'='AIR-093'
    AND ev.changes->'after'=to_jsonb(p))) AS unchanged
 FROM infrastructure.production_asset_links m JOIN infrastructure.assets a ON a.id=m.equipment_id
 JOIN infrastructure.preventive_plans p ON p.asset_id=a.id CROSS JOIN LATERAL jsonb_array_elements(p.steps) x
 WHERE m.production_id IN (1,2,3,27,33) GROUP BY m.production_id,a.code
)
SELECT CASE WHEN (d.pm,d.pp,d.steps,d.minutes,d.quality)=(w.pm,w.pp,w.steps,w.minutes,w.quality)
  AND (w.pid=3 OR d.unchanged) AND d.corrections=CASE WHEN w.pid=2 THEN 1 ELSE 0 END
  THEN 'OK' ELSE 'REVIEW' END AS flag,w.pid,w.code,d.pm,d.pp,d.steps,d.minutes,d.quality,d.corrections
 FROM wanted w LEFT JOIN counts d ON d.pid=w.pid AND d.code=w.code ORDER BY w.code;`);
 require('./air-retire.cjs')({previous,bundle,output,mapping,jobs});
};
