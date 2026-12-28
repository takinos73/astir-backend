-- PROD NEW. Read only. Expect five OK.
WITH wanted(pid,ids) AS (VALUES
 (3,ARRAY[1371,1376,2356,2422,2423,2424,2425,2426,2498]),
 (1,ARRAY[1224,1374,2354,2499,2480,2481,2482,2483,2484,2485,2486,2487,2488,2489]),
 (2,ARRAY[1367,1375,2355,2497,2463,2464,2465,2466,2467,2468]),
 (27,ARRAY[1200,1202,1247,2401,2405,2406,2407]),
 (33,ARRAY[1860,1862])
), counts AS (
 SELECT w.pid,cardinality(w.ids) AS expected,
  count(*) FILTER(WHERE t.id=ANY(w.ids) AND t.deleted_at IS NOT NULL AND t.status='Planned') AS transferred,
  count(t.id) FILTER(WHERE t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done') AS pending
 FROM wanted w LEFT JOIN public.maintenance_tasks t ON t.asset_id=w.pid GROUP BY w.pid,w.ids
)
SELECT CASE WHEN expected=transferred AND pending=0 THEN 'OK' ELSE 'REVIEW' END AS flag,counts.* FROM counts ORDER BY pid;
