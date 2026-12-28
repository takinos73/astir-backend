-- INFRASTRUCTURE inspector. Read only. Run before the first Done on U-M-001.
WITH expected(pid,code,sn) AS (VALUES
 (3,'U-M-001','1697'),(1,'U-M-002','2029'),(2,'U-M-003','3015'),
 (27,'U-M-004','1019/9.5363.40010'),(33,'U-M-005','ITJ669439')
), summary AS (
 SELECT e.*,a.name,
  m.stage='STAGED' AND m.serial_number=e.sn AND a.serial_number=e.sn AND a.code=e.code
   AND a.kind='EQUIPMENT' AND c.code='UTILITIES' AND s.code='U-SYS-001'
   AND l.name='Αεροστάσιο' AND pair.system_id IS NOT NULL AND pair.archived_at IS NULL
   AND a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL AND l.archived_at IS NULL
   AND NOT EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id=a.id)
   AND NOT EXISTS(SELECT FROM infrastructure.breakdowns WHERE asset_id=a.id AND deleted IS NULL)
   AND NOT EXISTS(SELECT FROM infrastructure.production_asset_links WHERE production_id=28) AS path_ok,
  (SELECT count(*) FROM infrastructure.preventive_plans WHERE asset_id=a.id AND kind='PM') AS pm,
  (SELECT count(*) FROM infrastructure.preventive_plans WHERE asset_id=a.id AND kind='PP') AS pp,
  totals.*,
  EXISTS(SELECT FROM infrastructure.audit_events ev WHERE ev.entity_id=a.id
    AND ev.entity_type='production_asset_links' AND ev.action='UPDATE' AND ev.changes->>'batch'='DSDX-087'
    AND ev.changes->'plans'=(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id)
     FROM infrastructure.preventive_plans p WHERE p.asset_id=a.id)) AS matches_import
 FROM expected e LEFT JOIN infrastructure.production_asset_links m ON m.production_id=e.pid
 LEFT JOIN infrastructure.assets a ON a.id=m.equipment_id
 LEFT JOIN infrastructure.systems s ON s.id=a.system_id
 LEFT JOIN infrastructure.categories c ON c.id=s.category_id
 LEFT JOIN infrastructure.locations l ON l.id=a.location_id
 LEFT JOIN infrastructure.system_locations pair ON pair.system_id=s.id AND pair.location_id=l.id
 CROSS JOIN LATERAL (
  SELECT count(*) AS steps,coalesce(sum((step->>'minutes')::int),0) AS minutes,
    array_agg(step->>'production_task_id' ORDER BY step->>'production_task_id') AS ids
  FROM infrastructure.preventive_plans p CROSS JOIN LATERAL jsonb_array_elements(p.steps) step
  WHERE p.asset_id=a.id
 ) totals
)
SELECT CASE WHEN path_ok AND CASE WHEN pid=3 THEN matches_import AND pm=4 AND pp=1 AND steps=9 AND minutes=200
 AND ids=ARRAY['1371','1376','2356','2422','2423','2424','2425','2426','2498']
 ELSE pm=0 AND pp=0 END THEN 'OK' ELSE 'REVIEW' END AS flag,
 pid,code,sn,name,pm,pp,steps,minutes,ids FROM summary ORDER BY code;
