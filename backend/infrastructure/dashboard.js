// One reader snapshot. Never send technicians, notes, files or the step logs.
export const dashboardSQL = `
WITH work AS (
 SELECT system_code,code,'Planned' AS kind, 'U-WO-'||lpad(wo::text,greatest(4,length(wo::text)),'0') AS ref,title,due::date AS due,
        false AS safety,false AS quality,1 AS pending
 FROM infrastructure.utility_planned WHERE id IS NOT NULL AND finished_at IS NULL
 UNION ALL
 SELECT system_code,code,kind,'U-'||kind||'-'||lpad(number::text,greatest(3,length(number::text)),'0')||' / '||cycle,title,due::date,
        flags.safety,flags.quality,flags.pending
 FROM infrastructure.utility_preventive p
 CROSS JOIN LATERAL (
   SELECT bool_or(value->>'impact' IN ('safety','safety_quality')) AS safety,
          bool_or(value->>'impact' IN ('quality','safety_quality')) AS quality,
          count(*)::int AS pending
   FROM jsonb_array_elements(p.steps) WHERE NOT (value ? 'log')
 ) flags WHERE id IS NOT NULL AND flags.pending>0
), repairs AS (
 SELECT system_code,code,count(*)::int AS repairs,
   sum((task->'done'->>'minutes')::int) AS minutes,
   max(coalesce(task->'done'->>'workEnd',task->'done'->>'at')::timestamptz) AS latest
 FROM infrastructure.utility_breakdowns CROSS JOIN LATERAL jsonb_array_elements(tasks) task
 WHERE id IS NOT NULL AND deleted IS NULL AND NOT (task ? 'deleted') AND task ? 'done'
 GROUP BY system_code,code
), targets AS (
 SELECT system_code,code,name,kind,location_name,serial_number
 FROM infrastructure.utility_inventory WHERE archived_at IS NULL
 UNION ALL
 SELECT DISTINCT w.system_code,w.code,s.name,'SYSTEM',NULL,NULL
 FROM work w JOIN infrastructure.utility_systems s ON s.code=w.system_code
 WHERE w.system_code=w.code
)
SELECT i.*,s.name AS system,h.production_id,h.production_model,
 r.repairs,r.minutes,r.latest,
 (SELECT json_agg(w ORDER BY due,ref) FROM work w
   WHERE w.system_code=i.system_code AND w.code=i.code) AS jobs
FROM targets i JOIN infrastructure.utility_systems s ON s.code=i.system_code
LEFT JOIN infrastructure.utility_history_links h ON h.system_code=i.system_code AND h.code=i.code
LEFT JOIN repairs r ON r.system_code=i.system_code AND r.code=i.code
WHERE current_user='astir_utilities_reader' AND session_user=current_user`;
