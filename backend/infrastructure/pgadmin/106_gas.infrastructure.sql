-- 7.6.1 | ASTIR CMMS - INFRASTRUCTURE | Read only. Include locations without approval.
WITH gas AS (
 SELECT s.id,s.code,s.name FROM infrastructure.systems s
 JOIN infrastructure.categories c ON c.id=s.category_id
 WHERE s.code='U-SYS-004' AND c.code='UTILITIES' AND c.archived_at IS NULL AND s.archived_at IS NULL
), places AS (
 SELECT l.id,l.code,l.name,l.archived_at FROM infrastructure.locations l
 WHERE l.archived_at IS NULL OR EXISTS (SELECT FROM infrastructure.assets a JOIN gas g ON a.system_id=g.id WHERE a.location_id=l.id)
)
SELECT CASE WHEN g.id IS NULL THEN 'SYSTEM MISSING'
 WHEN m.system_id IS NULL OR m.archived_at IS NOT NULL OR l.archived_at IS NOT NULL THEN 'NOT APPROVED'
 ELSE 'APPROVED' END AS mapping,
 g.code AS system_code,g.name AS system_name,l.code AS location_code,l.name AS location_name,
 a.code,a.kind,a.name,a.serial_number,a.archived_at,link.production_id,link.stage,
 p.kind AS plan_type,p.title,p.due,p.months,p.frequency_hours,jsonb_array_length(p.steps) AS steps,
 (SELECT count(*) FROM infrastructure.planned_tasks w WHERE w.asset_id=a.id AND w.finished_at IS NULL) AS open_planned,
 (SELECT count(*) FROM infrastructure.breakdowns b WHERE b.asset_id=a.id AND b.deleted IS NULL) AS bd_total
FROM (VALUES(1)) anchor(n) LEFT JOIN gas g ON true LEFT JOIN places l ON true
LEFT JOIN infrastructure.system_locations m ON m.system_id=g.id AND m.location_id=l.id
LEFT JOIN infrastructure.assets a ON a.system_id=g.id AND a.location_id=l.id
LEFT JOIN infrastructure.production_asset_links link ON link.equipment_id=a.id
LEFT JOIN infrastructure.preventive_plans p ON p.asset_id=a.id
ORDER BY mapping,l.code,a.code,p.kind,p.title;
