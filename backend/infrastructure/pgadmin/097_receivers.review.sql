-- PROD NEW. Read only. Inspect the 3 pending jobs before allocating any work.
WITH source AS (SELECT a.id FROM public.assets a JOIN public.lines l ON l.id=a.line_id
 WHERE a.id=28 AND a.active AND btrim(a.model)='ΑΕΡΟΦΥΛΑΚΙΑ'
 AND btrim(a.serial_number::text)='0000' AND upper(btrim(l.name))='AIR STATION'), jobs AS (
 SELECT t.id,t.task,t.section,t.unit,t.status,t.impact,t.duration_min,t.frequency_hours,
   t.planned_start_at AT TIME ZONE 'Europe/Athens' AS starts,t.due_date AT TIME ZONE 'Europe/Athens' AS due,
   t.breakdown_id,t.scheduled_maintenance_id, nullif(btrim(t.notes),'') IS NOT NULL AS notes_present,
   (SELECT count(*) FROM public.attachments f WHERE f.entity_type='TASK' AND f.entity_id=t.id) task_files,
   (SELECT count(*) FROM public.preventive_rule_attachment_links r WHERE r.task_id=t.id) shared_files,
   (SELECT count(*) FROM public.task_executions x WHERE x.task_id=t.id) executions,
   pa.package_id,v.assignment_id,v.id visit_id,vt.task_order,v.cycle_due_date,v.closed_at,
   coalesce(v.definition_snapshot->>'title',p.title) package_title,p.interval_months,
   v.definition_snapshot->'tasks' IS DISTINCT FROM p.tasks AS template_changed,
   (SELECT count(*) FROM public.attachments f WHERE f.entity_type='PREVENTIVE_VISIT' AND f.entity_id=v.id) visit_files
 FROM source s JOIN public.maintenance_tasks t ON t.asset_id=s.id
 LEFT JOIN public.preventive_package_visit_tasks vt ON vt.task_id=t.id
 LEFT JOIN public.preventive_package_visits v ON v.id=vt.visit_id
 LEFT JOIN public.preventive_package_assignments pa ON pa.id=v.assignment_id AND pa.asset_id=s.id
 LEFT JOIN public.preventive_packages p ON p.id=pa.package_id
 WHERE t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done'
)
SELECT CASE WHEN (SELECT count(*) FROM source)=1 AND (SELECT count(*) FROM jobs)=3
 AND (SELECT count(DISTINCT id) FROM jobs)=3 AND (SELECT count(*) FROM public.task_executions WHERE asset_id=28)=3
 AND (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=28)=8
 THEN 'OK' ELSE 'REVIEW' END AS inventory,j.*
 FROM (VALUES(1)) sentinel(n) LEFT JOIN jobs j ON true ORDER BY j.visit_id NULLS FIRST,j.task_order,j.id;
