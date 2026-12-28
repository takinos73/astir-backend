// Stage identities only. The Production model and serial are source snapshots.
// ID 28 covers several receivers and stays exclusively in Production.
module.exports=({bundle,output,previous})=>{
 const plan=`(VALUES
 (1,'CSD 125(T) SFC','2029','CSD 125(T) SFC SN','Αεροσυμπιεστής','KAESER','933701f4-3184-469c-9b3a-93e3b349d6f6'::uuid,'U-M-002'),
 (2,'CSDX 137','3015','CSDX 137','Αεροσυμπιεστής',NULL,NULL,NULL),
 (3,'DSDX 243','1697','DSDX 243','Αεροσυμπιεστής','KAESER','f3565ed6-d2dd-459d-8a5d-bd2caa1720c3','U-M-001'),
 (27,'KAESER TH-371-FE (ΞΗΡΑΝΤΗΣ )','1019/9.5363.40010','TH-371-FE','Ξηραντής','KAESER',NULL,NULL),
 (33,'ATLAS SCOPCO FX21','ITJ669439','FX21','Ξηραντής',NULL,NULL,NULL)
 ) p(pid,model,sn,target_model,category,maker,uid,code)`;
 const source=`WITH station AS (
 SELECT a.id,btrim(a.model) AS model,btrim(a.serial_number::text) AS sn,a.active
 FROM public.assets a JOIN public.lines l ON l.id=a.line_id WHERE upper(btrim(l.name))='AIR STATION'
 )
 SELECT p.pid,p.model,p.sn,coalesce(a.model=p.model AND a.sn=p.sn AND a.active
   AND (SELECT count(*) FROM public.assets WHERE upper(btrim(serial_number::text))=p.sn)=1,false) AS ok
 FROM ${plan} LEFT JOIN station a ON a.id=p.pid`;
 const guard=`IF EXISTS(SELECT FROM (${source}) r WHERE NOT ok)
 THEN RAISE EXCEPTION 'AIR STATION inventory changed. Repeat inventory.'; END IF;
 `;
 const path=`FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
 JOIN infrastructure.categories c ON c.id=s.category_id
 JOIN infrastructure.locations l ON l.id=a.location_id
 JOIN infrastructure.system_locations pair ON pair.system_id=s.id AND pair.location_id=l.id
 WHERE a.kind='EQUIPMENT' AND a.archived_at IS NULL AND s.archived_at IS NULL AND l.archived_at IS NULL
 AND c.archived_at IS NULL AND pair.archived_at IS NULL AND c.code='UTILITIES'
 AND s.code='U-SYS-001' AND l.name='Αεροστάσιο'`;
 const check=installed=>`SELECT p.pid,p.model,p.sn,a.code,
  coalesce(${installed?'m.production_id=p.pid AND m.stage=\'STAGED\' AND m.model=p.model AND m.serial_number=p.sn AND':'CASE WHEN p.pid=3 THEN m.production_id=3 AND m.stage=\'STAGED\' AND m.serial_number=p.sn AND m.model=p.model ELSE m.production_id IS NULL END AND'}
   CASE WHEN p.uid IS NOT NULL THEN a.id=p.uid AND a.code=p.code AND a.model=p.target_model
      AND a.serial_number=p.sn AND a.maker=p.maker
    ${installed?`ELSE a.id=m.equipment_id AND a.serial_number=p.sn
      AND a.model IS NOT DISTINCT FROM p.target_model`:`ELSE NOT EXISTS(SELECT FROM infrastructure.assets x WHERE
       upper(btrim(x.serial_number))=p.sn
       OR (p.target_model IS NOT NULL AND upper(btrim(x.model))=p.target_model))`}
   END ${installed?`AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_type='production_asset_links'
       AND e.entity_id=m.equipment_id AND e.action='CREATE' AND e.changes->'after'=to_jsonb(m))`:''},false) AS ok
 FROM ${plan}
 LEFT JOIN infrastructure.production_asset_links m ON m.production_id=p.pid OR m.equipment_id=p.uid
 LEFT JOIN (SELECT a.* ${path}) a ON a.id=coalesce(p.uid,m.equipment_id)`;
 const report=q=>`SELECT r.*,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (${q}) r ORDER BY pid;`;
 output('079_air_production.sql','-- PROD NEW. Read only. Expect five OK. ID 28 excluded.\n'+report(source));
 output('079_air_inspector.sql','-- INFRASTRUCTURE. Read only. Expect five OK before staging.\n'+report(check(false)));
 output('081_air.verify.sql','-- INFRASTRUCTURE. Read only. Expect five OK after staging.\n'+report(check(true)));
 const make=(undo,sql)=>bundle(false,{rotated:true,pre:previous,after:previous,
  title:undo?'Undo untouched AIR STATION batch only':'AIR STATION identity staging only. Excludes ID 28.',
  before:undo?'':guard,cleanup:undo?'':guard,sql});
 output('080_air.up.sql',make(false,`
DO $air$
DECLARE
 r record;
 equipment uuid;
 sid uuid;
 loc uuid;
 saved infrastructure.production_asset_links%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(7208001);
 SELECT a.system_id,a.location_id INTO STRICT sid,loc ${path}
 AND a.code='U-M-001' FOR UPDATE OF a;
 PERFORM 1 FROM infrastructure.assets WHERE code='U-M-002' FOR UPDATE;
 IF EXISTS(SELECT FROM (${check(false)}) checks WHERE NOT ok)
 THEN RAISE EXCEPTION 'AIR STATION target changed or already linked'; END IF;
 FOR r IN SELECT * FROM ${plan} WHERE pid<>3 ORDER BY pid LOOP
   equipment:=r.uid;
   IF equipment IS NULL THEN
     INSERT INTO infrastructure.assets(system_id,location_id,kind,name,equipment_type,maker,model,serial_number)
     VALUES(sid,loc,'EQUIPMENT',r.model,r.category,r.maker,r.target_model,r.sn)
     RETURNING id INTO equipment;
   END IF;
   INSERT INTO infrastructure.production_asset_links(production_id,equipment_id,serial_number,model)
   VALUES(r.pid,equipment,r.sn,r.model) RETURNING * INTO saved;
   INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   SELECT session_user::text,'production_asset_links',equipment,'CREATE',
     jsonb_build_object('after',to_jsonb(saved),'batch','AIR-080','new_asset',r.uid IS NULL,'asset',to_jsonb(a))
   FROM infrastructure.assets a WHERE a.id=equipment;
 END LOOP;
 IF EXISTS(SELECT FROM (${check(true)}) checks WHERE NOT ok)
 THEN RAISE EXCEPTION 'Incomplete AIR STATION staging'; END IF;
END $air$;`));
 output('080_air.down.sql',make(true,`
DO $air$
DECLARE
 r record;
 n int:=0;
BEGIN
 PERFORM pg_advisory_xact_lock(7208001);
 FOR r IN SELECT m.*,e.changes,to_jsonb(a) AS current_asset FROM infrastructure.production_asset_links m
 JOIN infrastructure.assets a ON a.id=m.equipment_id
 JOIN infrastructure.audit_events e ON e.entity_type='production_asset_links' AND e.entity_id=a.id
   AND e.action='CREATE' AND e.changes->>'batch'='AIR-080' AND e.changes->'after'=to_jsonb(m)
 WHERE m.production_id IN (1,2,27,33) AND m.stage='STAGED' ORDER BY m.production_id FOR UPDATE OF m,a LOOP
   IF r.changes->'asset' IS DISTINCT FROM r.current_asset
    OR EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id=r.equipment_id)
    OR EXISTS(SELECT FROM infrastructure.preventive_plans WHERE asset_id=r.equipment_id)
    OR EXISTS(SELECT FROM infrastructure.breakdowns WHERE asset_id=r.equipment_id)
    OR EXISTS(SELECT FROM infrastructure.asset_profiles WHERE asset_id=r.equipment_id)
   THEN RAISE EXCEPTION 'Equipment changed or in use. Stop.'; END IF;
   DELETE FROM infrastructure.production_asset_links WHERE production_id=r.production_id;
   INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   VALUES(session_user::text,'production_asset_links',r.equipment_id,'ARCHIVE',jsonb_build_object('before',r.changes->'after','batch','AIR-080'));
   IF r.changes->>'new_asset'='true' THEN
     UPDATE infrastructure.assets SET archived_at=clock_timestamp() WHERE id=r.equipment_id;
   END IF;
   n:=n+1;
 END LOOP;
 IF n<>4 THEN RAISE EXCEPTION 'Expected four untouched links'; END IF;
END $air$;`));
 return require('./equipment-history.cjs')({bundle,output,previous});
};
