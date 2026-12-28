-- PROD NEW. Read only. Expect six OK after retirement.
WITH checked AS (SELECT e.pid,e.code,a.model,a.active,a.xmin::text AS revision,
  (a.id=e.pid AND btrim(a.serial_number::text)=e.sn AND btrim(a.model)=e.model
   AND upper(btrim(l.name))='AIR STATION'
   AND (SELECT count(*) FROM public.assets WHERE upper(btrim(serial_number::text))=e.sn)=1
   AND (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=e.pid AND id=ANY(w.ids)
     AND deleted_at IS NOT NULL AND status='Planned')=cardinality(w.ids)
   AND NOT EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id=e.pid AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')
   AND NOT EXISTS(SELECT FROM public.breakdowns WHERE asset_id=e.pid AND status IS DISTINCT FROM 'CLOSED')
   AND NOT EXISTS(SELECT FROM public.scheduled_maintenance WHERE asset_id=e.pid AND status IS DISTINCT FROM 'CLOSED')
   AND NOT EXISTS(SELECT FROM public.maintenance_reports WHERE asset_id=e.pid AND status IN ('NEW','UNDER_REVIEW'))
   AND NOT EXISTS(SELECT FROM public.preventive_package_assignments pa
     JOIN public.preventive_package_visits v ON v.assignment_id=pa.id
     LEFT JOIN public.preventive_package_visit_tasks vt ON vt.visit_id=v.id
     WHERE pa.asset_id=e.pid AND v.closed_at IS NULL AND (vt.task_id IS NULL OR vt.task_id<>ALL(w.ids)))
  ) AS valid
 FROM (VALUES (3,'1697','U-M-001','DSDX 243'),(1,'2029','U-M-002','CSD 125(T) SFC'),(2,'3015','U-M-003','CSDX 137'),
 (27,'1019/9.5363.40010','U-M-004','KAESER TH-371-FE (ΞΗΡΑΝΤΗΣ )'),(33,'ITJ669439','U-M-005','ATLAS SCOPCO FX21')) e(pid,sn,code,model) JOIN (VALUES (3,ARRAY[1371,1376,2356,2422,2423,2424,2425,2426,2498],4,1),
 (1,ARRAY[1224,1374,2354,2480,2481,2482,2483,2484,2485,2486,2487,2488,2489,2499],4,2),
 (2,ARRAY[1367,1375,2355,2463,2464,2465,2466,2467,2468,2497],4,1),
 (27,ARRAY[1200,1202,1247,2401,2405,2406,2407],4,1),
 (33,ARRAY[1860,1862],2,0)
 ) w(pid,ids,pm,pp) ON w.pid=e.pid
 LEFT JOIN public.assets a ON a.id=e.pid LEFT JOIN public.lines l ON l.id=a.line_id)
SELECT CASE WHEN valid AND NOT active THEN 'OK' ELSE 'REVIEW' END flag,pid,code,model,active FROM checked
UNION ALL
SELECT CASE WHEN a.active AND btrim(a.serial_number::text)='0000' THEN 'OK' ELSE 'REVIEW' END,28,'Production',a.model,a.active
FROM (VALUES(28)) v(id) LEFT JOIN public.assets a ON a.id=v.id ORDER BY pid;
