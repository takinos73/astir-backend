-- PROD NEW. One row per AIR STATION asset, including idle and inactive.
-- Serial counts cover all Production lines. Task counts are raw rows, not UI cards.
WITH inventory AS (
 SELECT a.id, a.model, a.serial_number, a.active, a.idle_since, l.name AS line_name,
        nullif(upper(btrim(a.serial_number::text)), '') AS serial_key
 FROM public.assets a LEFT JOIN public.lines l ON l.id=a.line_id
), all_assets AS (
 SELECT i.*, count(serial_key) OVER (PARTITION BY serial_key) AS serial_matches FROM inventory i
), station AS (
 SELECT * FROM all_assets WHERE upper(btrim(line_name))='AIR STATION'
), tasks AS (
 SELECT t.id,t.asset_id,t.deleted_at,t.status,t.frequency_hours,
        EXISTS(SELECT FROM public.preventive_package_visit_tasks x WHERE x.task_id=t.id) AS in_pp
 FROM public.maintenance_tasks t JOIN station a ON a.id=t.asset_id
), visits AS (
 SELECT p.asset_id,v.id,v.closed_at FROM public.preventive_package_assignments p
 JOIN station a ON a.id=p.asset_id JOIN public.preventive_package_visits v ON v.assignment_id=p.id
)
SELECT statement_timestamp() AS checked_at,count(*) OVER () AS station_assets,a.*,
 (SELECT count(*) FROM tasks t WHERE t.asset_id=a.id) AS tasks_total,
 (SELECT count(*) FROM tasks t WHERE t.asset_id=a.id AND t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done') AS pending,
 (SELECT count(*) FROM tasks t WHERE t.asset_id=a.id AND t.deleted_at IS NULL AND NOT t.in_pp AND t.frequency_hours>0) AS pm_recurring,
 (SELECT count(*) FROM public.task_executions e WHERE e.asset_id=a.id) AS executions,
 (SELECT count(*) FROM public.breakdowns b WHERE b.asset_id=a.id) AS bd_total,
 (SELECT count(*) FROM public.breakdowns b WHERE b.asset_id=a.id AND b.status IS DISTINCT FROM 'CLOSED') AS bd_not_closed,
 (SELECT count(*) FROM public.scheduled_maintenance s WHERE s.asset_id=a.id) AS sm_total,
 (SELECT count(*) FROM public.scheduled_maintenance s WHERE s.asset_id=a.id AND s.status IS DISTINCT FROM 'CLOSED') AS sm_not_closed,
 (SELECT count(*) FROM public.preventive_package_assignments p WHERE p.asset_id=a.id) AS pp_assignments,
 (SELECT count(*) FROM visits v WHERE v.asset_id=a.id) AS pp_visits,
 (SELECT count(*) FROM visits v WHERE v.asset_id=a.id AND v.closed_at IS NULL) AS pp_open,
 (SELECT count(*) FROM public.attachments f JOIN tasks t ON t.id=f.entity_id WHERE f.entity_type='TASK' AND t.asset_id=a.id) AS task_files,
 (SELECT count(*) FROM public.attachments f JOIN visits v ON v.id=f.entity_id WHERE f.entity_type='PREVENTIVE_VISIT' AND v.asset_id=a.id) AS visit_files
FROM station a ORDER BY a.model,a.id;
