-- Run each SELECT separately in its indicated pgAdmin connection.
-- Compare the two exports locally. A serial match is only a candidate.
-- Confirm model, location and physical identity before approving any mapping.

-- 1. ASTIR CMMS - PROD NEW. Include all lines so utilities outside AIR STATION
-- are not missed. Counts are inventory totals including historical records.
WITH inventory AS (
  SELECT a.id, l.name AS line_name, a.model, a.serial_number,
         NULLIF(upper(btrim(a.serial_number::text)), '') AS serial_key
  FROM public.assets a LEFT JOIN public.lines l ON l.id = a.line_id
)
SELECT i.*, count(serial_key) OVER (PARTITION BY serial_key) AS serial_matches,
       (SELECT count(*) FROM public.maintenance_tasks t WHERE t.asset_id = i.id) AS tasks,
       (SELECT count(*) FROM public.task_executions e WHERE e.asset_id = i.id) AS executions,
       (SELECT count(*) FROM public.breakdowns b WHERE b.asset_id = i.id) AS breakdowns
FROM inventory i ORDER BY line_name, model, id;

-- 2. ASTIR CMMS - INFRASTRUCTURE (inspector). Keep archived entries visible
-- to identify historical duplicates. Do not auto-match missing serials.
WITH inventory AS (
  SELECT a.id, a.code, a.name, s.code AS system_code, l.name AS location_name,
         a.maker, a.model, a.serial_number, a.archived_at,
         NULLIF(upper(btrim(a.serial_number::text)), '') AS serial_key
  FROM infrastructure.assets a
  JOIN infrastructure.systems s ON s.id = a.system_id
  JOIN infrastructure.categories c ON c.id = s.category_id
  JOIN infrastructure.locations l ON l.id = a.location_id
  WHERE c.code = 'UTILITIES' AND a.kind = 'EQUIPMENT'
)
SELECT i.*, count(serial_key) OVER (PARTITION BY serial_key) AS serial_matches
FROM inventory i ORDER BY system_code, code;
