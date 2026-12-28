-- Read only. PROD NEW. Stop on REVIEW.
SELECT name,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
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
SELECT name,coalesce(ok,false) AS ok FROM checks) results ORDER BY name;
