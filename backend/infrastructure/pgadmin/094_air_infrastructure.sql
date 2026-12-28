-- INFRASTRUCTURE inspector. Read only. Run before assignments or executions.
WITH wanted(pid,code,pm,pp,steps,minutes,quality) AS (VALUES
 (3,'U-M-001',4,1,9,200,0),(1,'U-M-002',4,2,14,335,0),(2,'U-M-003',4,1,10,195,0),
 (27,'U-M-004',4,1,7,270,1),(33,'U-M-005',2,0,2,22,1)
), counts AS (
 SELECT m.production_id AS pid,a.code,count(DISTINCT p.id) FILTER(WHERE p.kind='PM') AS pm,
   count(DISTINCT p.id) FILTER(WHERE p.kind='PP') AS pp,count(*) AS steps,
   sum((x->>'minutes')::int) AS minutes,count(*) FILTER(WHERE x->>'impact'='quality') AS quality,
   count(*) FILTER(WHERE x ? 'next_template') AS corrections,
   bool_and(EXISTS(SELECT FROM infrastructure.audit_events ev WHERE ev.entity_id=p.id
    AND ev.entity_type='preventive_plans' AND ev.action='CREATE' AND ev.changes->>'batch'='AIR-093'
    AND ev.changes->'after'=to_jsonb(p))) AS unchanged
 FROM infrastructure.production_asset_links m JOIN infrastructure.assets a ON a.id=m.equipment_id
 JOIN infrastructure.preventive_plans p ON p.asset_id=a.id CROSS JOIN LATERAL jsonb_array_elements(p.steps) x
 WHERE m.production_id IN (1,2,3,27,33) GROUP BY m.production_id,a.code
)
SELECT CASE WHEN (d.pm,d.pp,d.steps,d.minutes,d.quality)=(w.pm,w.pp,w.steps,w.minutes,w.quality)
  AND (w.pid=3 OR d.unchanged) AND d.corrections=CASE WHEN w.pid=2 THEN 1 ELSE 0 END
  THEN 'OK' ELSE 'REVIEW' END AS flag,w.pid,w.code,d.pm,d.pp,d.steps,d.minutes,d.quality,d.corrections
 FROM wanted w LEFT JOIN counts d ON d.pid=w.pid AND d.code=w.code ORDER BY w.code;
