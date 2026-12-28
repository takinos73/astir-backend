-- INFRASTRUCTURE. Read only. Three OK before any work or assignments.
 SELECT CASE WHEN a.archived_at IS NULL AND a.bounds=z.bounds AND p.steps IS NOT NULL
   AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_id=p.id AND e.entity_type='preventive_plans'
     AND e.changes->>'batch'='AIR-100' AND e.changes->'after'=to_jsonb(p))
   AND (SELECT sum((x->>'minutes')::int) FROM jsonb_array_elements(p.steps) x)=CASE WHEN z.line=0 THEN 15 ELSE 50 END
   THEN 'OK' ELSE 'REVIEW' END flag,a.code,z.label,p.kind,p.due,p.frequency_hours,p.months,
   jsonb_array_length(p.steps) steps,(SELECT sum((x->>'minutes')::int) FROM jsonb_array_elements(p.steps) x) minutes
 FROM (VALUES
   (0,'Κοινή εξυδάτωση αεροφυλακίων','Κοινή βαλβίδα εξυδάτωσης · U-M-006 και U-M-007'),
   (1,'Φίλτρανση γραμμής 01','U-M-006 → AF2006P → KAESER TH-371-FE (U-M-004) → AF2006M'),
   (2,'Φίλτρανση γραμμής 02','U-M-007 → AF2006P → ATLAS COPCO FX21 (U-M-005) → AF2006M')
 ) z(line,label,bounds) LEFT JOIN infrastructure.assets a ON a.name=z.label AND a.archived_at IS NULL
  AND (a.system_id,a.location_id) IN (SELECT s.id,l.id FROM infrastructure.systems s JOIN infrastructure.categories c ON c.id=s.category_id
 JOIN infrastructure.system_locations m ON m.active_system_id=s.id
 JOIN infrastructure.locations l ON l.id=m.active_location_id
 WHERE s.code='U-SYS-001' AND c.code='UTILITIES' AND l.name='Αεροστάσιο'
 AND s.archived_at IS NULL AND c.archived_at IS NULL AND l.archived_at IS NULL)
 LEFT JOIN infrastructure.preventive_plans p ON p.asset_id=a.id ORDER BY z.line;
