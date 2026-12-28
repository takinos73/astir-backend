-- PROD NEW / astircmms. Read only. Explain every failed job predicate in 088.
-- No note contents or attachment names are returned. Keep exact source timestamps.
WITH inspected AS (
 SELECT t.asset_id, t.id AS task_id, a.package_id, x.visit_id, x.task_order,
   t.status, t.impact, t.duration_min, t.frequency_hours,
   extract(epoch FROM (t.due_date-t.planned_start_at))-60*t.duration_min AS delta_seconds,
   array_remove(ARRAY[
     CASE WHEN t.status IS DISTINCT FROM 'Planned' THEN 'status' END,
     CASE WHEN t.breakdown_id IS NOT NULL THEN 'breakdown' END,
     CASE WHEN t.scheduled_maintenance_id IS NOT NULL THEN 'scheduled maintenance' END,
     CASE WHEN coalesce(length(btrim(t.task)),0) NOT BETWEEN 1 AND 120 THEN 'title' END,
     CASE WHEN coalesce(t.duration_min,0) NOT BETWEEN 1 AND 9999 THEN 'duration' END,
     CASE WHEN t.due_date IS NULL THEN 'missing due' END,
     CASE WHEN t.impact IS DISTINCT FROM 'normal' THEN 'impact' END,
     CASE WHEN nullif(btrim(t.notes),'') IS NOT NULL THEN 'notes' END,
     CASE WHEN EXISTS(SELECT FROM public.attachments f WHERE f.entity_type='TASK'
       AND f.entity_id=t.id) THEN 'task files' END,
     CASE WHEN EXISTS(SELECT FROM public.preventive_rule_attachment_links r
       WHERE r.task_id=t.id) THEN 'shared files' END,
     CASE WHEN x.visit_id IS NULL AND coalesce(t.frequency_hours,0)<=0 THEN 'PM frequency' END
   ],NULL) || CASE WHEN x.visit_id IS NULL THEN ARRAY[]::text[] ELSE array_remove(ARRAY[
     CASE WHEN a.asset_id IS DISTINCT FROM t.asset_id THEN 'asset link' END,
     CASE WHEN v.closed_at IS NOT NULL THEN 'visit closed' END,
     CASE WHEN (a.next_due_date=v.cycle_due_date) IS NOT TRUE THEN 'assignment due' END,
     CASE WHEN p.archived_at IS NOT NULL THEN 'package archived' END,
     CASE WHEN p.tasks IS DISTINCT FROM v.definition_snapshot->'tasks' THEN 'template changed' END,
     CASE WHEN coalesce(p.interval_months,0) NOT BETWEEN 1 AND 120 THEN 'months' END,
     CASE WHEN coalesce(x.task_order,0)<=0 THEN 'step order' END,
     CASE WHEN t.planned_start_at IS NULL THEN 'missing start'
       WHEN t.due_date-t.planned_start_at<>t.duration_min*interval '1 minute' THEN 'time mismatch' END,
     CASE WHEN EXISTS(SELECT FROM public.task_executions e WHERE e.task_id=t.id) THEN 'execution' END,
     CASE WHEN EXISTS(SELECT FROM public.attachments f WHERE f.entity_type='PREVENTIVE_VISIT'
       AND f.entity_id=v.id) THEN 'visit files' END
   ],NULL) END AS reasons
 FROM public.maintenance_tasks t
 LEFT JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 LEFT JOIN public.preventive_package_visits v ON v.id=x.visit_id
 LEFT JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
 LEFT JOIN public.preventive_packages p ON p.id=a.package_id
 WHERE t.asset_id IN (1,2,27,33) AND t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done'
)
SELECT asset_id,package_id,visit_id,reasons,delta_seconds,impact,status,
 count(*) AS affected,array_agg(task_id ORDER BY task_order,task_id) AS task_ids
FROM inspected WHERE cardinality(reasons)>0
GROUP BY asset_id,package_id,visit_id,reasons,delta_seconds,impact,status
ORDER BY asset_id,visit_id,min(task_id);
