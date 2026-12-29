-- PROD NEW | Read only. Returns only mismatches and relevant visit history.
WITH mismatch AS (
 SELECT * FROM (VALUES
   ('serial matches',1,(SELECT count(*) FROM public.assets WHERE lower(btrim(serial_number::text))='ngas')),
   ('asset assignments',1,(SELECT count(*) FROM public.preventive_package_assignments WHERE asset_id=49)),
   ('assignment 19 visits',3,(SELECT count(*) FROM public.preventive_package_visits WHERE assignment_id=19)),
   ('PP0022 visit history',3,(SELECT count(*) FROM public.preventive_package_visits v
     JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
     JOIN (VALUES (22,DATE '2026-11-27',true),(24,DATE '2026-12-27',true),
                  (25,DATE '2027-01-16',false)) expected_visit(id,due,closed)
       ON v.id=expected_visit.id AND v.cycle_due_date=expected_visit.due
       AND (v.closed_at IS NOT NULL)=expected_visit.closed
     WHERE a.id=19 AND a.asset_id=49 AND a.package_id=22
       AND (SELECT count(*) FROM public.preventive_package_visit_tasks x WHERE x.visit_id=v.id)=6)),
   ('visit and task links',12,(SELECT count(*) FROM public.preventive_package_visit_tasks WHERE visit_id IN (24,25) OR task_id BETWEEN 2635 AND 2646)),
   ('breakdowns',0,(SELECT count(*) FROM public.breakdowns WHERE asset_id=49)),
   ('scheduled maintenance',0,(SELECT count(*) FROM public.scheduled_maintenance WHERE asset_id=49)),
   ('open reports',0,(SELECT count(*) FROM public.maintenance_reports WHERE asset_id=49 AND status IN ('NEW','UNDER_REVIEW'))),
   ('other pending tasks',0,(SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=49 AND id NOT BETWEEN 2641 AND 2646
   AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')),
   ('asset executions',12,(SELECT count(*) FROM public.task_executions WHERE asset_id=49)),
   ('pending step executions',0,(SELECT count(*) FROM public.task_executions WHERE task_id BETWEEN 2641 AND 2646)),
   ('visit 24 attachments',1,(SELECT count(*) FROM public.attachments WHERE entity_type='PREVENTIVE_VISIT' AND entity_id=24)),
   ('pending attachments',0,(SELECT count(*) FROM public.attachments WHERE (entity_type='PREVENTIVE_VISIT' AND entity_id=25)
     OR (entity_type='TASK' AND entity_id BETWEEN 2641 AND 2646))),
   ('shared files',0,(SELECT count(*) FROM public.preventive_rule_attachment_links WHERE task_id BETWEEN 2641 AND 2646))
 ) AS checks(check_name,expected,actual)
 WHERE actual<>expected
)
SELECT check_name,expected,actual,
 CASE WHEN check_name IN ('assignment 19 visits','PP0022 visit history','asset assignments','asset executions','visit and task links') THEN
 (SELECT jsonb_agg(jsonb_build_object('assignment',a.id,'package',a.package_id,
   'visit',v.id,'cycle',v.cycle_due_date,'closed',v.closed_at IS NOT NULL,
   'steps',(SELECT count(*) FROM public.preventive_package_visit_tasks x WHERE x.visit_id=v.id))
   ORDER BY a.id,v.id)
  FROM public.preventive_package_assignments a LEFT JOIN public.preventive_package_visits v ON v.assignment_id=a.id
  WHERE a.asset_id=49)
 WHEN check_name='other pending tasks' THEN
 (SELECT jsonb_agg(t.id ORDER BY t.id) FROM public.maintenance_tasks t WHERE t.asset_id=49
   AND t.id NOT BETWEEN 2641 AND 2646 AND t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done')
 END AS detail
FROM mismatch
UNION ALL SELECT 'OK',0,0,NULL WHERE NOT EXISTS (SELECT FROM mismatch);
