-- INFRASTRUCTURE inspector. Two OK immediately after 098 and before edits.
SELECT CASE WHEN a.name=r.label AND a.archived_at IS NULL AND a.kind='EQUIPMENT'
  AND a.equipment_type='Δοχείο πίεσης' AND (a.system_id,a.location_id) IN (SELECT s.id,l.id FROM infrastructure.systems s JOIN infrastructure.categories c ON c.id=s.category_id
 JOIN infrastructure.system_locations m ON m.active_system_id=s.id
 JOIN infrastructure.locations l ON l.id=m.active_location_id
 WHERE s.code='U-SYS-001' AND c.code='UTILITIES' AND l.name='Αεροστάσιο'
 AND s.archived_at IS NULL AND c.archived_at IS NULL AND l.archived_at IS NULL)
  AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_type='receiver_staging'
   AND e.entity_id=a.id AND e.action='CREATE' AND e.changes->>'batch'='AIR-098' AND e.changes->'asset'=to_jsonb(a))
  AND NOT EXISTS(SELECT FROM infrastructure.production_asset_links WHERE equipment_id=a.id OR production_id=28)
  THEN 'OK' ELSE 'REVIEW' END AS flag,a.id,a.code,r.label,r.sn
 FROM (VALUES ('Αεροφυλάκιο 01','AIR-REC-01'),('Αεροφυλάκιο 02','AIR-REC-02')) r(label,sn) LEFT JOIN infrastructure.assets a ON a.serial_number=r.sn ORDER BY r.sn;
