-- PROD NEW. Read only. Expect OK.
 SELECT CASE WHEN EXISTS(SELECT 1 FROM public.assets a JOIN public.lines l ON l.id=a.line_id
 WHERE a.id=28 AND NOT a.active AND btrim(a.model)='ΑΕΡΟΦΥΛΑΚΙΑ'
 AND btrim(a.serial_number::text)='0000' AND upper(btrim(l.name))='AIR STATION')
  AND NOT EXISTS(SELECT FROM public.assets WHERE id IN (1,2,3,27,33) AND active)
  AND (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=28 AND id IN (2505,2506,2507) AND deleted_at IS NOT NULL)=3
  AND NOT EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id=28 AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')
  AND (SELECT count(*) FROM public.task_executions WHERE asset_id=28)=3
  THEN 'OK' ELSE 'REVIEW' END AS flag,
  (SELECT count(*) FROM public.task_executions WHERE asset_id=28) AS retained_executions,
  (SELECT count(*) FROM public.assets WHERE id IN (1,2,3,27,28,33) AND active) AS remaining_active;
