-- ASTIR CMMS - PROD NEW / astircmms. One SELECT, no changes.
-- Show all pending tasks plus every member of an open PP (including done
-- or deleted members). Include empty visits and flag conflicting links.
WITH target AS (
  SELECT id FROM public.assets
  WHERE id=3 AND btrim(serial_number::text)='1697' AND btrim(model)='DSDX 243'
    AND (SELECT count(*) FROM public.assets WHERE btrim(serial_number::text)='1697')=1
), own_tasks AS (
  SELECT t.* FROM public.maintenance_tasks t JOIN target a ON a.id=t.asset_id
), visits AS (
  SELECT v.id AS visit_id, a.asset_id AS owner_id, a.id AS assignment_id,
         p.id AS package_id, v.cycle_due_date, v.closed_at,
         coalesce(v.definition_snapshot->>'interval_months',p.interval_months::text) AS months,
         x.task_id
  FROM public.preventive_package_visits v
  JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
  JOIN public.preventive_packages p ON p.id=a.package_id
  LEFT JOIN public.preventive_package_visit_tasks x ON x.visit_id=v.id
  WHERE a.asset_id=(SELECT id FROM target) OR x.task_id IN (SELECT id FROM own_tasks)
), work AS (
  SELECT t.id AS task_id, t.task, t.status, t.deleted_at IS NOT NULL AS deleted,
         t.due_date, t.frequency_hours, t.duration_min, t.asset_id,
         v.visit_id, v.owner_id, v.assignment_id, v.package_id,
         v.cycle_due_date, v.closed_at, v.months,
         CASE WHEN v.visit_id IS NOT NULL AND t.asset_id IS DISTINCT FROM v.owner_id THEN 'CHECK LINK'
              WHEN v.visit_id IS NOT NULL AND v.closed_at IS NOT NULL THEN 'CHECK CLOSED PP'
              WHEN v.visit_id IS NOT NULL THEN 'PP'
              WHEN t.breakdown_id IS NOT NULL THEN 'BD'
              WHEN t.scheduled_maintenance_id IS NOT NULL THEN 'SM'
              WHEN t.frequency_hours>0 THEN 'PM'
              WHEN t.is_planned THEN 'PLANNED' ELSE 'CHECK TYPE' END AS kind
  FROM own_tasks t FULL JOIN visits v ON v.task_id=t.id
  WHERE (t.asset_id=(SELECT id FROM target) AND t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done')
     OR (v.owner_id=(SELECT id FROM target) AND v.closed_at IS NULL)
)
SELECT statement_timestamp() AS checked_at, kind, task_id, task, status, deleted,
       due_date, frequency_hours, duration_min, package_id, assignment_id, visit_id,
       cycle_due_date, months,
       (SELECT count(*) FROM public.task_executions e WHERE e.task_id=w.task_id) AS executions,
       (SELECT max(e.executed_at) FROM public.task_executions e WHERE e.task_id=w.task_id) AS last_execution
FROM work w
ORDER BY visit_id NULLS LAST, due_date, task_id;
