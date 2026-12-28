-- 7.4.1 INFRASTRUCTURE inspector. SELECT only. Expect five OK.
SELECT name,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (

WITH checks(name,ok) AS (VALUES
 ('07 unique Utilities equipment',EXISTS(
   SELECT FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
   JOIN infrastructure.locations l ON l.id=a.location_id JOIN infrastructure.categories c ON c.id=s.category_id
   WHERE a.id='f3565ed6-d2dd-459d-8a5d-bd2caa1720c3' AND a.code='U-M-001' AND a.kind='EQUIPMENT'
     AND btrim(a.serial_number)='1697' AND btrim(a.model)='DSDX 243' AND a.maker='KAESER'
     AND s.code='U-SYS-001' AND c.code='UTILITIES' AND l.name='Αεροστάσιο'
     AND a.archived_at IS NULL AND l.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL)
   AND (SELECT count(*) FROM infrastructure.assets WHERE btrim(serial_number)='1697')=1),
 ('08 no target work',NOT EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id='f3565ed6-d2dd-459d-8a5d-bd2caa1720c3')
   AND NOT EXISTS(SELECT FROM infrastructure.preventive_plans WHERE asset_id='f3565ed6-d2dd-459d-8a5d-bd2caa1720c3')),
 ('09 one deleted BD retained',(SELECT count(*) FROM infrastructure.breakdowns WHERE asset_id='f3565ed6-d2dd-459d-8a5d-bd2caa1720c3')=1
   AND EXISTS(SELECT FROM infrastructure.breakdowns WHERE asset_id='f3565ed6-d2dd-459d-8a5d-bd2caa1720c3' AND deleted IS NOT NULL))
)
SELECT name,coalesce(ok,false) AS ok FROM checks
UNION ALL SELECT '10 staged link and audit',EXISTS(SELECT FROM infrastructure.production_asset_links m WHERE m.production_id=3 AND m.equipment_id='f3565ed6-d2dd-459d-8a5d-bd2caa1720c3' AND m.stage='STAGED'
 AND m.serial_number='1697' AND m.model='DSDX 243'
 AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_type='production_asset_links'
   AND e.entity_id=m.equipment_id AND e.action='CREATE' AND e.changes->'after'=to_jsonb(m)))
UNION ALL SELECT '11 approved location',EXISTS(
 SELECT FROM infrastructure.production_asset_links m JOIN infrastructure.assets a ON a.id=m.equipment_id
 JOIN infrastructure.system_locations pair ON pair.system_id=a.system_id AND pair.location_id=a.location_id
 WHERE m.production_id=3 AND pair.archived_at IS NULL)
) results ORDER BY name;
