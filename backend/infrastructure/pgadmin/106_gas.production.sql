-- 7.6.1 | ASTIR CMMS - PROD NEW | Read only. Visit 24 is the reference, not a new order.
WITH source AS (
 SELECT a.id,a.model,a.serial_number,a.active,l.name AS line_name,pa.id AS assignment_id,
        pa.package_id,v.cycle_due_date AS reference_due,v.closed_at AS reference_closed
 FROM public.preventive_package_visits v
 JOIN public.preventive_package_assignments pa ON pa.id=v.assignment_id
 JOIN public.assets a ON a.id=pa.asset_id
 LEFT JOIN public.lines l ON l.id=a.line_id
 WHERE v.id=24
), visits AS (
 SELECT s.id AS asset_id,pa.package_id,pa.id AS assignment_id,pa.next_due_date,v.id AS visit_id,
        v.cycle_due_date,v.closed_at,p.interval_months,p.title,
        v.definition_snapshot->'tasks' IS DISTINCT FROM p.tasks AS template_changed,
        (SELECT count(*) FROM public.attachments f WHERE f.entity_type='PREVENTIVE_VISIT' AND f.entity_id=v.id) AS files
 FROM source s JOIN public.preventive_package_assignments pa ON pa.asset_id=s.id
 JOIN public.preventive_packages p ON p.id=pa.package_id
 JOIN public.preventive_package_visits v ON v.assignment_id=pa.id
 WHERE v.id=24 OR v.closed_at IS NULL
), jobs AS (
 SELECT s.id AS asset_id,t.id,t.task,t.section,t.unit,t.impact,t.status,t.duration_min,t.frequency_hours,
        t.planned_start_at AT TIME ZONE 'Europe/Athens' AS starts,t.due_date AT TIME ZONE 'Europe/Athens' AS due,
        t.deleted_at IS NOT NULL AS deleted,t.breakdown_id,t.scheduled_maintenance_id,
        vt.visit_id,vt.task_order,
        (SELECT count(*) FROM public.task_executions x WHERE x.task_id=t.id) AS executions,
        (SELECT count(*) FROM public.attachments f WHERE f.entity_type='TASK' AND f.entity_id=t.id) AS task_files,
        (SELECT count(*) FROM public.preventive_rule_attachment_links r WHERE r.task_id=t.id) AS shared_files,
        nullif(btrim(t.notes),'') IS NOT NULL AS notes_present
 FROM source s JOIN public.maintenance_tasks t ON t.asset_id=s.id
 LEFT JOIN public.preventive_package_visit_tasks vt ON vt.task_id=t.id
 WHERE vt.visit_id IN (SELECT visit_id FROM visits)
    OR (t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done')
), summary AS (
 SELECT s.*,
   (SELECT count(*) FROM public.assets WHERE lower(btrim(serial_number::text))='ngas') AS sn_matches,
   (SELECT count(*) FROM public.task_executions WHERE asset_id=s.id) AS executions_total,
   (SELECT count(*) FROM public.breakdowns WHERE asset_id=s.id) AS bd_total,
   (SELECT count(*) FROM public.scheduled_maintenance WHERE asset_id=s.id) AS sm_total,
   (SELECT count(*) FROM visits WHERE closed_at IS NULL AND package_id=22) AS open_pp22,
   (SELECT count(*) FROM visits WHERE visit_id=24 AND files>0) AS reference_with_file
 FROM source s
)
SELECT CASE WHEN s.active AND s.package_id=22 AND lower(btrim(s.serial_number::text))='ngas'
 AND s.sn_matches=1 AND s.reference_closed IS NOT NULL AND s.reference_with_file=1
 AND s.open_pp22=1 AND v.package_id=22 AND v.assignment_id=s.assignment_id AND v.interval_months=1
 AND j.asset_id=s.id AND j.deleted=false AND lower(j.impact)='safety'
 AND count(j.id) OVER (PARTITION BY v.visit_id)=6 AND sum(j.duration_min) OVER (PARTITION BY v.visit_id)=95
 AND ((v.visit_id=24 AND j.status='Done' AND j.executions=1)
   OR (v.closed_at IS NULL AND j.status='Planned' AND j.executions=0))
 THEN 'MATCH' ELSE 'REVIEW' END AS flag,
 s.id AS production_id,s.model,s.serial_number,s.line_name,s.active,s.sn_matches,
 s.executions_total,s.bd_total,s.sm_total,s.open_pp22,
 v.package_id,v.assignment_id,coalesce(v.visit_id,j.visit_id) AS visit,v.cycle_due_date,v.closed_at,
 v.files,v.title,v.interval_months,v.next_due_date,v.template_changed,j.task_order,j.id AS task_id,j.task,j.section,j.unit,
 j.impact,j.status,j.duration_min,j.frequency_hours,j.starts,j.due,j.executions,j.deleted,
 j.breakdown_id,j.scheduled_maintenance_id,j.task_files,j.shared_files,j.notes_present
FROM (VALUES(1)) anchor(n) LEFT JOIN summary s ON true
LEFT JOIN (visits v FULL JOIN jobs j ON j.visit_id=v.visit_id) ON true
ORDER BY visit NULLS LAST,j.task_order,j.id;
