-- PROD NEW. Read only. Check pilot and inventory remaining work. ID 28 stays separate.
WITH expected(pid,sn,pending,pm,pp) AS (VALUES
 (3,'1697',0,0,0),(1,'2029',14,4,2),(2,'3015',10,4,1),
 (27,'1019/9.5363.40010',7,4,1),(33,'ITJ669439',2,2,0)
), jobs AS (
 SELECT t.asset_id,t.id,t.task,t.frequency_hours,t.duration_min,t.due_date,
  t.planned_start_at,x.visit_id,x.task_order,v.assignment_id,a.package_id,
  coalesce(v.definition_snapshot->>'interval_months',p.interval_months::text) AS months,
  coalesce(t.status='Planned' AND t.breakdown_id IS NULL AND t.scheduled_maintenance_id IS NULL
   AND length(btrim(t.task)) BETWEEN 1 AND 120 AND t.duration_min BETWEEN 1 AND 9999
   AND t.due_date IS NOT NULL AND t.impact='normal' AND nullif(btrim(t.notes),'') IS NULL
   AND NOT EXISTS(SELECT FROM public.attachments f WHERE (f.entity_type='TASK' AND f.entity_id=t.id)
     OR (f.entity_type='PREVENTIVE_VISIT' AND f.entity_id=v.id))
   AND NOT EXISTS(SELECT FROM public.preventive_rule_attachment_links r WHERE r.task_id=t.id)
   AND CASE WHEN x.visit_id IS NULL THEN t.frequency_hours>0 ELSE
    a.asset_id=t.asset_id AND v.closed_at IS NULL AND a.next_due_date=v.cycle_due_date
    AND p.archived_at IS NULL AND p.tasks IS NOT DISTINCT FROM v.definition_snapshot->'tasks'
    AND p.interval_months BETWEEN 1 AND 120 AND x.task_order>0
    AND t.due_date-t.planned_start_at=t.duration_min*interval '1 minute'
    AND NOT EXISTS(SELECT FROM public.task_executions e WHERE e.task_id=t.id)
   END,false) AS valid
 FROM public.maintenance_tasks t
 LEFT JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 LEFT JOIN public.preventive_package_visits v ON v.id=x.visit_id
 LEFT JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
 LEFT JOIN public.preventive_packages p ON p.id=a.package_id
 WHERE t.asset_id IN (SELECT pid FROM expected) AND t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done'
), summary AS (
 SELECT e.pid,a.model,e.sn,count(j.id) AS pending,
  count(j.id) FILTER(WHERE j.visit_id IS NULL) AS pm,count(DISTINCT j.visit_id) AS pp,
  coalesce(sum(j.duration_min),0) AS minutes,
  (SELECT count(*) FROM public.task_executions WHERE asset_id=e.pid) AS executions,
  (SELECT count(*) FROM public.breakdowns WHERE asset_id=e.pid) AS bd,
  (SELECT count(*) FROM public.preventive_package_visits v JOIN public.preventive_package_assignments pa
    ON pa.id=v.assignment_id WHERE pa.asset_id=e.pid AND v.closed_at IS NOT NULL) AS closed_pp,
  a.active AND upper(btrim(l.name))='AIR STATION' AND btrim(a.serial_number::text)=e.sn
   AND (SELECT count(*) FROM public.assets WHERE upper(btrim(serial_number::text))=e.sn)=1
   AND count(j.id)=e.pending AND count(DISTINCT j.id)=e.pending
   AND count(j.id) FILTER(WHERE j.visit_id IS NULL)=e.pm AND count(DISTINCT j.visit_id)=e.pp
   AND count(*) FILTER(WHERE NOT j.valid)=0
   AND NOT EXISTS(SELECT FROM public.breakdowns WHERE asset_id=e.pid AND status IS DISTINCT FROM 'CLOSED')
   AND NOT EXISTS(SELECT FROM public.scheduled_maintenance WHERE asset_id=e.pid AND status IS DISTINCT FROM 'CLOSED')
   AND (e.pid<>3 OR (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=3 AND deleted_at IS NOT NULL
    AND status='Planned' AND id IN (1371,1376,2498,2356,2422,2423,2424,2425,2426))=9) AS ok,
  array_agg(j.id ORDER BY j.visit_id NULLS FIRST,j.task_order,j.id) FILTER(WHERE j.id IS NOT NULL) AS ids,
  array_agg(j.id ORDER BY j.id) FILTER(WHERE NOT j.valid) AS review_ids,
  jsonb_agg(jsonb_build_object('id',j.id,'task',j.task,'hours',j.frequency_hours,'minutes',j.duration_min,
    'package',j.package_id,'assignment',j.assignment_id,'visit',j.visit_id,'months',j.months,'step',j.task_order,
    'start',j.planned_start_at AT TIME ZONE 'Europe/Athens','due',j.due_date AT TIME ZONE 'Europe/Athens')
    ORDER BY j.visit_id NULLS FIRST,j.task_order,j.id) FILTER(WHERE j.id IS NOT NULL) AS details
 FROM expected e LEFT JOIN public.assets a ON a.id=e.pid LEFT JOIN public.lines l ON l.id=a.line_id
 LEFT JOIN jobs j ON j.asset_id=e.pid
 GROUP BY e.pid,e.sn,e.pending,e.pm,e.pp,a.model,a.active,l.name,a.serial_number
)
SELECT CASE WHEN ok AND (pid<>3 OR (executions=18 AND bd=3 AND closed_pp=1))
 THEN 'OK' ELSE 'REVIEW' END AS flag,summary.* FROM summary ORDER BY pid;
