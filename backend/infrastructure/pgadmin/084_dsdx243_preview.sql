-- 7.4.1 PROD NEW. SELECT only. Five previews or a single REVIEW row.
WITH baseline AS (
WITH target AS (
 SELECT a.id FROM public.assets a JOIN public.lines l ON l.id=a.line_id
 WHERE a.id=3 AND btrim(a.model)='DSDX 243' AND btrim(a.serial_number::text)='1697'
   AND l.name='AIR STATION' AND a.active IS TRUE
), tasks AS (
 SELECT * FROM public.maintenance_tasks WHERE asset_id=3
), pending AS (
 SELECT * FROM tasks WHERE deleted_at IS NULL AND status IS DISTINCT FROM 'Done'
), visits AS (
 SELECT v.id,v.closed_at,v.cycle_due_date,a.id AS assignment_id,a.package_id,
   coalesce(v.definition_snapshot->>'interval_months',p.interval_months::text) AS months
 FROM public.preventive_package_assignments a JOIN public.preventive_packages p ON p.id=a.package_id
 JOIN public.preventive_package_visits v ON v.assignment_id=a.id WHERE a.asset_id=3
), expected(id,hours,due,minutes,visit_id) AS (
 VALUES (1371,480,date '2026-12-15',10,NULL::int),(1376,720,date '2026-12-15',5,NULL),
 (2498,1440,date '2027-01-21',20,NULL),(2356,1440,date '2027-05-31',15,NULL),
 (2422,NULL,date '2027-11-13',60,11),(2423,NULL,date '2027-11-13',30,11),
 (2424,NULL,date '2027-11-13',45,11),(2425,NULL,date '2027-11-13',5,11),(2426,NULL,date '2027-11-13',10,11)
), actual AS (
 SELECT t.id,t.frequency_hours,(t.due_date AT TIME ZONE 'Europe/Athens')::date,t.duration_min,x.visit_id
 FROM pending t LEFT JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 WHERE t.status='Planned' AND t.breakdown_id IS NULL AND t.scheduled_maintenance_id IS NULL
), checks(name,ok) AS (VALUES
 ('01 unique active DSDX 243',EXISTS(SELECT FROM target) AND
   (SELECT count(*) FROM public.assets WHERE btrim(serial_number::text)='1697')=1),
 ('02 25 tasks and nine pending',(SELECT count(*) FROM tasks)=25 AND (SELECT count(*) FROM pending)=9),
 ('03 PM and PP identities, dates, frequencies and durations',
   NOT EXISTS (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
   AND NOT EXISTS (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected)),
 ('04 executions linked',(SELECT count(*) FROM public.task_executions WHERE asset_id=3)=18
   AND NOT EXISTS(SELECT FROM public.task_executions e LEFT JOIN public.maintenance_tasks t ON t.id=e.task_id
     WHERE (e.asset_id=3 OR t.asset_id=3) AND e.asset_id IS DISTINCT FROM t.asset_id)
   AND NOT EXISTS(SELECT FROM public.task_executions WHERE task_id IN (2422,2423,2424,2425,2426))),
 ('05 three closed BD and no SM',(SELECT count(*) FROM public.breakdowns WHERE asset_id=3)=3
   AND NOT EXISTS(SELECT FROM public.breakdowns WHERE asset_id=3 AND status IS DISTINCT FROM 'CLOSED')
   AND NOT EXISTS(SELECT FROM public.scheduled_maintenance WHERE asset_id=3)),
 ('06 PP16 assignment 13 and visit 11',(SELECT count(*) FROM public.preventive_package_assignments WHERE asset_id=3)=1
   AND (SELECT count(*) FROM visits)=2 AND (SELECT count(*) FROM visits WHERE closed_at IS NULL)=1
   AND EXISTS(SELECT FROM visits WHERE id=11 AND assignment_id=13 AND package_id=16 AND months='12'
     AND closed_at IS NULL AND cycle_due_date=date '2027-11-13')
   AND (SELECT count(*) FROM public.preventive_package_visit_tasks WHERE visit_id=11)=5
   AND NOT EXISTS(SELECT FROM visits v JOIN public.preventive_package_visit_tasks x ON x.visit_id=v.id
     LEFT JOIN tasks t ON t.id=x.task_id WHERE t.id IS NULL))
)
SELECT name,coalesce(ok,false) AS ok FROM checks),
pkg AS (
 SELECT v.id,coalesce(v.definition_snapshot->>'title',p.title) AS title,
   v.cycle_due_date AS due,p.interval_months AS months,
   p.tasks IS DISTINCT FROM v.definition_snapshot->'tasks' AS changed,
   a.next_due_date=v.cycle_due_date AND p.archived_at IS NULL AND p.interval_months=12
     AND v.closed_at IS NULL AND a.asset_id=3 AND a.id=13 AND p.id=16 AS valid
 FROM public.preventive_package_visits v
 JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
 JOIN public.preventive_packages p ON p.id=a.package_id WHERE v.id=11
), items AS (
 SELECT t.id,t.task,t.duration_min,t.frequency_hours,x.visit_id,x.task_order,
   coalesce('PP-'||x.visit_id,'PM-'||t.id) AS source_key,
   CASE WHEN x.visit_id IS NULL THEN t.task ELSE p.title END AS title,
   coalesce(p.due,(t.due_date AT TIME ZONE 'Europe/Athens')::date) AS due,
   p.months,t.planned_start_at AT TIME ZONE 'Europe/Athens' AS starts,
   t.due_date AT TIME ZONE 'Europe/Athens' AS ends,
   t.section,t.unit,t.impact,nullif(btrim(t.notes),'') IS NOT NULL AS has_notes,
   (SELECT count(*) FROM public.preventive_rule_attachment_links r WHERE r.task_id=t.id) AS shared_files,
   (SELECT count(*) FROM public.attachments f WHERE f.entity_type='TASK' AND f.entity_id=t.id) AS task_files
 FROM public.maintenance_tasks t
 LEFT JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 LEFT JOIN pkg p ON p.id=x.visit_id
 WHERE t.asset_id=3 AND t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done'
), plans AS (
 SELECT source_key, CASE WHEN visit_id IS NULL THEN 'PM' ELSE 'PP' END AS kind,
   title,due,frequency_hours,months,sum(duration_min) AS minutes,
   array_agg(id ORDER BY task_order) AS ids,
   jsonb_agg(jsonb_build_object('title',task,'minutes',duration_min) ORDER BY task_order) AS steps,
   jsonb_agg(jsonb_build_object('id',id,'start',starts,'due',ends,'section',section,
    'unit',unit,'impact',impact,'notes_present',has_notes,'shared_files',shared_files,
    'task_files',task_files) ORDER BY task_order) AS source_details
 FROM items GROUP BY source_key,visit_id,title,due,frequency_hours,months
), checks AS (
 SELECT * FROM baseline
 UNION ALL SELECT '07 package definition and assignment',
   EXISTS(SELECT FROM pkg WHERE valid AND NOT changed)
 UNION ALL SELECT '08 complete ordered PP',
   (SELECT array_agg(task_order::int ORDER BY task_order) FROM items WHERE visit_id=11)=ARRAY[1,2,3,4,5]
 UNION ALL SELECT '09 titles and durations',
   NOT EXISTS(SELECT FROM items WHERE coalesce(length(btrim(task)),0) NOT BETWEEN 1 AND 120
    OR coalesce(length(btrim(title)),0) NOT BETWEEN 1 AND 120 OR duration_min NOT BETWEEN 1 AND 9999)
 UNION ALL SELECT '10 five distinct plans and 200 minutes',
   (SELECT count(*)=5 AND count(DISTINCT (kind,lower(btrim(title))))=5
    AND sum(minutes)=200 AND sum(jsonb_array_length(steps))=9 FROM plans)
 UNION ALL SELECT '11 open visit files',
   NOT EXISTS(SELECT FROM public.attachments WHERE entity_type='PREVENTIVE_VISIT' AND entity_id=11)
), gate AS (
 SELECT string_agg(name,', ' ORDER BY name) FILTER(WHERE ok IS NOT TRUE) AS problems FROM checks
)
SELECT CASE WHEN problems IS NULL THEN 'OK' ELSE 'REVIEW' END AS flag,problems,
 source_key,ids,kind,title,due,frequency_hours,months,minutes,steps,source_details
FROM gate LEFT JOIN plans ON problems IS NULL ORDER BY due,source_key;
