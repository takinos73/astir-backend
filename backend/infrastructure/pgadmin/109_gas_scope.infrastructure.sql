-- 7.6.3 | ASTIR CMMS - INFRASTRUCTURE | Read-only PP0022 coverage preview.
-- Confirm the station by name and code before cutover. Never infer it by numbering.
WITH gas AS (
 SELECT s.id FROM infrastructure.systems s
 JOIN infrastructure.categories c ON c.id=s.category_id
 WHERE s.code='U-SYS-004' AND c.code='UTILITIES'
   AND s.archived_at IS NULL AND c.archived_at IS NULL
), scope AS (
 SELECT l.code AS location_code,l.name AS location_name,a.code AS area_code,
        a.name AS area_name,a.id AS area_id,
        CASE WHEN l.code='LOC-001' AND a.code='U-Z-001' THEN 'BOILER'
             WHEN l.code='LOC-004' AND a.code='U-Z-002' THEN 'LITHO'
             WHEN l.code NOT IN ('LOC-001','LOC-004') AND a.code NOT IN ('U-Z-001','U-Z-002')
               THEN 'CONFIRM STATION' END AS site
 FROM gas g JOIN infrastructure.system_locations m ON m.active_system_id=g.id
 JOIN infrastructure.locations l ON l.id=m.active_location_id
 LEFT JOIN infrastructure.assets a ON a.system_id=g.id AND a.location_id=l.id
   AND a.kind='AREA' AND a.archived_at IS NULL
), checks AS (
 SELECT (SELECT count(*) FROM gas)=1 AND count(*)=3 AND count(DISTINCT location_code)=3
   AND count(DISTINCT area_id)=3 AND count(DISTINCT site)=3 AS mapped,
   (SELECT count(*) FROM infrastructure.preventive_plans p
     WHERE p.system_id IN (SELECT id FROM gas) OR p.asset_id IN (SELECT area_id FROM scope)) AS plans,
   (SELECT count(*) FROM infrastructure.production_asset_links WHERE production_id=49) AS links
 FROM scope
)
SELECT CASE WHEN NOT mapped OR plans<>0 OR links<>0 THEN 'REVIEW'
            WHEN site='CONFIRM STATION' THEN 'CONFIRM STATION' ELSE 'OK' END AS flag,
 location_code,location_name,area_code,area_name,area_id,
 CASE WHEN mapped THEN CASE WHEN site='CONFIRM STATION' THEN '2641-2644' ELSE '2641-2646' END END AS proposed_tasks,
 plans,links
FROM checks LEFT JOIN scope ON true ORDER BY location_code,area_code;
