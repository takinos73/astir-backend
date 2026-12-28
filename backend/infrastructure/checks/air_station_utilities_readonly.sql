-- INFRASTRUCTURE inspector. Include other systems to catch misplaced equipment.
-- Compare by production_id first, then serial_key and model. Never auto-link by serial.
WITH equipment AS (
 SELECT a.id,a.code,a.name,a.maker,a.model,a.serial_number,
        nullif(upper(btrim(a.serial_number)), '') AS serial_key,
        s.code AS system_code,l.name AS location_name,
        a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL
          AND l.archived_at IS NULL AS active_path,
        m.production_id,m.stage,m.serial_number AS staged_serial,m.model AS staged_model
 FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
 JOIN infrastructure.categories c ON c.id=s.category_id
 JOIN infrastructure.locations l ON l.id=a.location_id
 LEFT JOIN infrastructure.production_asset_links m ON m.equipment_id=a.id
 WHERE a.kind='EQUIPMENT' AND c.code='UTILITIES'
)
SELECT statement_timestamp() AS checked_at,a.*,
 count(serial_key) OVER (PARTITION BY serial_key) AS serial_matches,
 (SELECT count(*) FROM infrastructure.planned_tasks t WHERE t.asset_id=a.id) AS planned_total,
 (SELECT count(*) FROM infrastructure.planned_tasks t WHERE t.asset_id=a.id AND t.finished_at IS NULL) AS planned_open,
 (SELECT count(*) FROM infrastructure.preventive_plans p WHERE p.asset_id=a.id AND p.kind='PM') AS pm_plans,
 (SELECT count(*) FROM infrastructure.preventive_plans p WHERE p.asset_id=a.id AND p.kind='PP') AS pp_plans,
 (SELECT count(*) FROM infrastructure.preventive_visits v JOIN infrastructure.preventive_plans p ON p.id=v.plan_id WHERE p.asset_id=a.id) AS completed_visits,
 (SELECT count(*) FROM infrastructure.breakdowns b WHERE b.asset_id=a.id AND b.deleted IS NULL) AS bd_total,
 (SELECT count(*) FROM infrastructure.breakdowns b WHERE b.asset_id=a.id AND b.deleted IS NULL AND b.state<>'CLOSED') AS bd_open,
 (SELECT count(*) FROM infrastructure.breakdowns b WHERE b.asset_id=a.id AND b.deleted IS NOT NULL) AS bd_deleted
FROM equipment a ORDER BY (a.system_code='U-SYS-001') DESC,a.code;
