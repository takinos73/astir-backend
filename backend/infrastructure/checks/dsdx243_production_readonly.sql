-- ASTIR CMMS - PROD NEW / astircmms. One SELECT. No row locks or writes.
-- Pilot only. Counts are database records, not filtered dashboard KPIs.
-- A missing asset still returns one row. Never choose between duplicates automatically.
WITH candidates AS (
  SELECT a.id, a.model, a.serial_number, l.name AS line_name
  FROM public.assets a LEFT JOIN public.lines l ON l.id = a.line_id
  WHERE btrim(a.serial_number::text) = '1697'
), tasks AS (
  SELECT t.id,t.asset_id,t.deleted_at,t.status,t.frequency_hours
  FROM public.maintenance_tasks t JOIN candidates a ON a.id=t.asset_id
), visits AS (
  SELECT p.asset_id,v.id,v.closed_at
  FROM public.preventive_package_assignments p
  JOIN candidates a ON a.id=p.asset_id
  JOIN public.preventive_package_visits v ON v.assignment_id=p.id
)
SELECT current_database() AS db, statement_timestamp() AS checked_at,
       n.matches AS serial_matches, a.*,
       (SELECT count(*) FROM tasks t WHERE t.asset_id=a.id) AS tasks_total,
       (SELECT count(*) FROM tasks t WHERE t.asset_id=a.id AND t.deleted_at IS NULL
          AND t.status IS DISTINCT FROM 'Done') AS tasks_not_done,
       (SELECT count(*) FROM tasks t WHERE t.asset_id=a.id AND t.deleted_at IS NULL
          AND t.frequency_hours>0) AS recurring_tasks,
       (SELECT count(*) FROM public.task_executions e WHERE e.asset_id=a.id) AS executions,
       (SELECT count(*) FROM public.task_executions e LEFT JOIN public.maintenance_tasks t ON t.id=e.task_id
          WHERE (e.asset_id=a.id OR t.asset_id=a.id) AND e.asset_id IS DISTINCT FROM t.asset_id) AS execution_link_issues,
       (SELECT count(*) FROM public.breakdowns b WHERE b.asset_id=a.id) AS bd_total,
       (SELECT count(*) FROM public.breakdowns b WHERE b.asset_id=a.id AND b.status IS DISTINCT FROM 'CLOSED') AS bd_not_closed,
       (SELECT count(*) FROM public.scheduled_maintenance s WHERE s.asset_id=a.id) AS sm_total,
       (SELECT count(*) FROM public.scheduled_maintenance s WHERE s.asset_id=a.id AND s.status IS DISTINCT FROM 'CLOSED') AS sm_not_closed,
       (SELECT count(*) FROM public.preventive_package_assignments p WHERE p.asset_id=a.id) AS pp_assignments,
       (SELECT count(*) FROM visits v WHERE v.asset_id=a.id) AS pp_visits,
       (SELECT count(*) FROM visits v WHERE v.asset_id=a.id AND v.closed_at IS NULL) AS pp_open_visits,
       (SELECT count(*) FROM visits v JOIN public.preventive_package_visit_tasks x ON x.visit_id=v.id
          LEFT JOIN public.maintenance_tasks t ON t.id=x.task_id
          WHERE v.asset_id=a.id AND t.asset_id IS DISTINCT FROM v.asset_id) AS pp_link_issues
FROM (SELECT count(*) AS matches FROM candidates) n
LEFT JOIN candidates a ON true ORDER BY a.id;
