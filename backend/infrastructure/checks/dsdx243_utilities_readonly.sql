-- ASTIR CMMS - INFRASTRUCTURE / astircmms / inspector. One SELECT.
-- Include archived assets, conflicting equipment codes and serials across systems.
WITH candidates AS (
  SELECT a.id,a.code,a.kind,a.name,a.maker,a.model,a.serial_number,
         c.code AS category,s.code AS system_code,l.name AS location_name,
         a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL
           AND l.archived_at IS NULL AS active_path
  FROM infrastructure.assets a
  JOIN infrastructure.systems s ON s.id=a.system_id
  JOIN infrastructure.categories c ON c.id=s.category_id
  JOIN infrastructure.locations l ON l.id=a.location_id
  WHERE a.code='U-M-001' OR btrim(a.serial_number::text)='1697'
)
SELECT current_database() AS db, statement_timestamp() AS checked_at,
       n.matches AS candidates, a.*,
       (SELECT count(*) FROM infrastructure.planned_tasks t WHERE t.asset_id=a.id) AS planned_total,
       (SELECT count(*) FROM infrastructure.planned_tasks t WHERE t.asset_id=a.id AND t.finished_at IS NULL) AS planned_open,
       (SELECT count(*) FROM infrastructure.preventive_plans p WHERE p.asset_id=a.id AND p.kind='PM') AS pm_plans,
       (SELECT count(*) FROM infrastructure.preventive_plans p WHERE p.asset_id=a.id AND p.kind='PP') AS pp_plans,
       (SELECT count(*) FROM infrastructure.preventive_visits v JOIN infrastructure.preventive_plans p ON p.id=v.plan_id
          WHERE p.asset_id=a.id) AS completed_visits,
       (SELECT count(*) FROM infrastructure.breakdowns b WHERE b.asset_id=a.id) AS bd_including_deleted,
       (SELECT count(*) FROM infrastructure.breakdowns b WHERE b.asset_id=a.id AND b.deleted IS NULL AND b.state<>'CLOSED') AS bd_open,
       (SELECT count(*) FROM infrastructure.breakdowns b WHERE b.asset_id=a.id AND b.deleted IS NOT NULL) AS bd_deleted
FROM (SELECT count(*) AS matches FROM candidates) n
LEFT JOIN candidates a ON true ORDER BY a.code;
