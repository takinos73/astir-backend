-- INFRASTRUCTURE. Read only. Expect five OK after staging.
SELECT r.*,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (SELECT p.pid,p.model,p.sn,a.code,
  coalesce(m.production_id=p.pid AND m.stage='STAGED' AND m.model=p.model AND m.serial_number=p.sn AND
   CASE WHEN p.uid IS NOT NULL THEN a.id=p.uid AND a.code=p.code AND a.model=p.target_model
      AND a.serial_number=p.sn AND a.maker=p.maker
    ELSE a.id=m.equipment_id AND a.serial_number=p.sn
      AND a.model IS NOT DISTINCT FROM p.target_model
   END AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_type='production_asset_links'
       AND e.entity_id=m.equipment_id AND e.action='CREATE' AND e.changes->'after'=to_jsonb(m)),false) AS ok
 FROM (VALUES
 (1,'CSD 125(T) SFC','2029','CSD 125(T) SFC SN','Αεροσυμπιεστής','KAESER','933701f4-3184-469c-9b3a-93e3b349d6f6'::uuid,'U-M-002'),
 (2,'CSDX 137','3015','CSDX 137','Αεροσυμπιεστής',NULL,NULL,NULL),
 (3,'DSDX 243','1697','DSDX 243','Αεροσυμπιεστής','KAESER','f3565ed6-d2dd-459d-8a5d-bd2caa1720c3','U-M-001'),
 (27,'KAESER TH-371-FE (ΞΗΡΑΝΤΗΣ )','1019/9.5363.40010','TH-371-FE','Ξηραντής','KAESER',NULL,NULL),
 (33,'ATLAS SCOPCO FX21','ITJ669439','FX21','Ξηραντής',NULL,NULL,NULL)
 ) p(pid,model,sn,target_model,category,maker,uid,code)
 LEFT JOIN infrastructure.production_asset_links m ON m.production_id=p.pid OR m.equipment_id=p.uid
 LEFT JOIN (SELECT a.* FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
 JOIN infrastructure.categories c ON c.id=s.category_id
 JOIN infrastructure.locations l ON l.id=a.location_id
 JOIN infrastructure.system_locations pair ON pair.system_id=s.id AND pair.location_id=l.id
 WHERE a.kind='EQUIPMENT' AND a.archived_at IS NULL AND s.archived_at IS NULL AND l.archived_at IS NULL
 AND c.archived_at IS NULL AND pair.archived_at IS NULL AND c.code='UTILITIES'
 AND s.code='U-SYS-001' AND l.name='Αεροστάσιο') a ON a.id=coalesce(p.uid,m.equipment_id)) r ORDER BY pid;
