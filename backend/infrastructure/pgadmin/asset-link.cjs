// Phase 7.2. One staged identity link, never a second source of work.
// Production SELECTs run under the existing Production role, before/after
// the temporary owner switch. No cross-schema grants or foreign keys.
module.exports=({bundle,output,previous})=>{
 const source=`
WITH target AS (
 SELECT a.id FROM public.assets a JOIN public.lines l ON l.id=a.line_id
 WHERE a.id=3 AND btrim(a.model)='DSDX 243' AND btrim(a.serial_number::text)='1697'
   AND l.name='AIR STATION' AND a.active IS TRUE
), tasks AS (
 SELECT * FROM public.maintenance_tasks WHERE asset_id=3
), pending AS (
 SELECT * FROM tasks WHERE deleted_at IS NULL AND status IS DISTINCT FROM 'Done'
), visits AS (
 SELECT v.id,v.closed_at,v.cycle_due_date,a.id AS assignment_id,a.package_id,
   coalesce(v.definition_snapshot->>'interval_months',p.interval_months::text) AS months
 FROM public.preventive_package_assignments a JOIN public.preventive_packages p ON p.id=a.package_id
 JOIN public.preventive_package_visits v ON v.assignment_id=a.id WHERE a.asset_id=3
), expected(id,hours,due,minutes,visit_id) AS (
 VALUES (1371,480,date '2026-12-15',10,NULL::int),(1376,720,date '2026-12-15',5,NULL),
 (2498,1440,date '2027-01-21',20,NULL),(2356,1440,date '2027-05-31',15,NULL),
 (2422,NULL,date '2027-11-13',60,11),(2423,NULL,date '2027-11-13',30,11),
 (2424,NULL,date '2027-11-13',45,11),(2425,NULL,date '2027-11-13',5,11),(2426,NULL,date '2027-11-13',10,11)
), actual AS (
 SELECT t.id,t.frequency_hours,(t.due_date AT TIME ZONE 'Europe/Athens')::date,t.duration_min,x.visit_id
 FROM pending t LEFT JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 WHERE t.status='Planned' AND t.breakdown_id IS NULL AND t.scheduled_maintenance_id IS NULL
), checks(name,ok) AS (VALUES
 ('01 unique active DSDX 243',EXISTS(SELECT FROM target) AND
   (SELECT count(*) FROM public.assets WHERE btrim(serial_number::text)='1697')=1),
 ('02 25 tasks and nine pending',(SELECT count(*) FROM tasks)=25 AND (SELECT count(*) FROM pending)=9),
 ('03 PM and PP identities, dates, frequencies and durations',
   NOT EXISTS (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
   AND NOT EXISTS (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected)),
 ('04 executions linked',(SELECT count(*) FROM public.task_executions WHERE asset_id=3)=18
   AND NOT EXISTS(SELECT FROM public.task_executions e LEFT JOIN public.maintenance_tasks t ON t.id=e.task_id
     WHERE (e.asset_id=3 OR t.asset_id=3) AND e.asset_id IS DISTINCT FROM t.asset_id)
   AND NOT EXISTS(SELECT FROM public.task_executions WHERE task_id IN (2422,2423,2424,2425,2426))),
 ('05 three closed BD and no SM',(SELECT count(*) FROM public.breakdowns WHERE asset_id=3)=3
   AND NOT EXISTS(SELECT FROM public.breakdowns WHERE asset_id=3 AND status IS DISTINCT FROM 'CLOSED')
   AND NOT EXISTS(SELECT FROM public.scheduled_maintenance WHERE asset_id=3)),
 ('06 PP16 assignment 13 and visit 11',(SELECT count(*) FROM public.preventive_package_assignments WHERE asset_id=3)=1
   AND (SELECT count(*) FROM visits)=2 AND (SELECT count(*) FROM visits WHERE closed_at IS NULL)=1
   AND EXISTS(SELECT FROM visits WHERE id=11 AND assignment_id=13 AND package_id=16 AND months='12'
     AND closed_at IS NULL AND cycle_due_date=date '2027-11-13')
   AND (SELECT count(*) FROM public.preventive_package_visit_tasks WHERE visit_id=11)=5
   AND NOT EXISTS(SELECT FROM visits v JOIN public.preventive_package_visit_tasks x ON x.visit_id=v.id
     LEFT JOIN tasks t ON t.id=x.task_id WHERE t.id IS NULL))
)
SELECT name,coalesce(ok,false) AS ok FROM checks`;
 const id="f3565ed6-d2dd-459d-8a5d-bd2caa1720c3";
 const destination=`
WITH checks(name,ok) AS (VALUES
 ('07 unique Utilities equipment',EXISTS(
   SELECT FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
   JOIN infrastructure.locations l ON l.id=a.location_id JOIN infrastructure.categories c ON c.id=s.category_id
   WHERE a.id='${id}' AND a.code='U-M-001' AND a.kind='EQUIPMENT'
     AND btrim(a.serial_number)='1697' AND btrim(a.model)='DSDX 243' AND a.maker='KAESER'
     AND s.code='U-SYS-001' AND c.code='UTILITIES' AND l.name='Αεροστάσιο'
     AND a.archived_at IS NULL AND l.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL)
   AND (SELECT count(*) FROM infrastructure.assets WHERE btrim(serial_number)='1697')=1),
 ('08 no target work',NOT EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id='${id}')
   AND NOT EXISTS(SELECT FROM infrastructure.preventive_plans WHERE asset_id='${id}')),
 ('09 one deleted BD retained',(SELECT count(*) FROM infrastructure.breakdowns WHERE asset_id='${id}')=1
   AND EXISTS(SELECT FROM infrastructure.breakdowns WHERE asset_id='${id}' AND deleted IS NOT NULL))
)
SELECT name,coalesce(ok,false) AS ok FROM checks`;
 for(const [connection,query] of [['production',source],['inspector',destination]]){
   output('075_dsdx243_'+connection+'.sql',`-- Read only. ${connection==='production'?'PROD NEW':'INFRASTRUCTURE inspector'}. Stop on REVIEW.
SELECT name,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (${query}) results ORDER BY name;`);
 }
 const after=previous.replace("eleven registry tables","twelve registry tables")
   .replace("'planned_tasks','preventive_plans','preventive_visits','system_locations'","'planned_tasks','preventive_plans','preventive_visits','production_asset_links','system_locations'")
   .replaceAll("('breakdowns','preventive_plans','preventive_visits','planned_tasks'","('production_asset_links','breakdowns','preventive_plans','preventive_visits','planned_tasks'")
   .replace(",'SELECT'))=22",",'SELECT'))=23")+`
UNION ALL SELECT '35 staged identity constraints', (SELECT count(*)=3 FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname='production_asset_links'
 AND k.contype IN ('p','f','u') AND k.convalidated)`;
 const checkSource=`IF EXISTS (SELECT FROM (${source}) r WHERE NOT ok)
 THEN RAISE EXCEPTION 'Production changed. Repeat 075 checks.'; END IF;
 `;
 const table='infrastructure.production_asset_links';
 const sql=`
CREATE TABLE ${table} (
 production_id bigint PRIMARY KEY CHECK(production_id>0),
 equipment_id uuid NOT NULL UNIQUE REFERENCES infrastructure.assets(id) ON DELETE RESTRICT,
 serial_number text NOT NULL,
 model text NOT NULL,
 stage text NOT NULL DEFAULT 'STAGED' CHECK(stage='STAGED'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ${table} FROM PUBLIC;
GRANT SELECT ON ${table} TO astir_infra_inspector;
DO $stage$ BEGIN
 IF EXISTS (SELECT FROM (${destination}) r WHERE NOT ok)
 THEN RAISE EXCEPTION 'Utilities changed. Repeat 075 checks.'; END IF;
 INSERT INTO ${table}(production_id,equipment_id,serial_number,model) VALUES(3,'${id}','1697','DSDX 243');
 INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
 SELECT session_user::text,'production_asset_links',equipment_id,'CREATE',jsonb_build_object('after',to_jsonb(m))
 FROM ${table} m WHERE production_id=3;
END $stage$;`;
 const match=`m.production_id=3 AND m.equipment_id='${id}' AND m.stage='STAGED'
 AND m.serial_number='1697' AND m.model='DSDX 243'
 AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_type='production_asset_links'
   AND e.entity_id=m.equipment_id AND e.action='CREATE' AND e.changes->'after'=to_jsonb(m))`;
 output('076_dsdx243.up.sql',bundle(false,{title:'Stage DSDX 243 identity only, no work cutover',rotated:true,pre:previous,
   before:checkSource,cleanup:checkSource,sql,after}));
 output('077_asset_links.verify.sql',`-- Read only. PROD NEW. Expect 40 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('078_dsdx243.verify.sql',`-- Read only. INFRASTRUCTURE inspector. Expect 4 OK.
SELECT name,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${destination}
UNION ALL SELECT '10 staged link and audit',EXISTS(SELECT FROM ${table} m WHERE ${match})
) results ORDER BY name;`);
 output('076_dsdx243.down.sql',bundle(false,{title:'Undo only this staged pilot before cutover',rotated:true,pre:after,after:previous,sql:`
LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE;
DO $undo$ BEGIN
 IF (SELECT count(*) FROM ${table})<>1 OR NOT EXISTS(SELECT FROM ${table} m WHERE ${match})
 THEN RAISE EXCEPTION 'Pilot changed. Refusing rollback.'; END IF;
 INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
 SELECT session_user::text,'production_asset_links',equipment_id,'ARCHIVE',jsonb_build_object('before',to_jsonb(m))
 FROM ${table} m;
END $undo$;
DROP TABLE ${table} RESTRICT;`}));
 const current=require('./air-station.cjs')({bundle,output,previous:after});
 const pilot={};
 require('./pilot-preview.cjs')({source,destination,match,table,output(file,text){
   output(file,text);
   pilot[file.includes('preview')?'preview':'target']=text.trim().replace(/;$/,'');
 }});
 require('./pilot-cutover.cjs')({bundle,output,previous:current,id,...pilot});
};
