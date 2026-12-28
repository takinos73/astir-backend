// 7.5. Retire only the reviewed Production identities. No DDL or history edits.
module.exports=({previous,bundle,output,mapping,jobs})=>{
 const ids="1,2,3,27,33";
 const targets=mapping.replace("(VALUES ","(VALUES (3,'1697','U-M-001','DSDX 243'),");
 const work=`(VALUES (3,ARRAY[1371,1376,2356,2422,2423,2424,2425,2426,2498],4,1),
 ${[1,2,27,33].map(pid=>`(${pid},ARRAY[${jobs.filter(j=>j.pid===pid).map(j=>j.id).sort((a,b)=>a-b)}],${pid===33?2:4},${pid===1?2:pid===33?0:1})`).join(",\n ")}
 ) w(pid,ids,pm,pp)`;
 const source=`SELECT e.pid,e.code,a.model,a.active,a.xmin::text AS revision,
  (a.id=e.pid AND btrim(a.serial_number::text)=e.sn AND btrim(a.model)=e.model
   AND upper(btrim(l.name))='AIR STATION'
   AND (SELECT count(*) FROM public.assets WHERE upper(btrim(serial_number::text))=e.sn)=1
   AND (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=e.pid AND id=ANY(w.ids)
     AND deleted_at IS NOT NULL AND status='Planned')=cardinality(w.ids)
   AND NOT EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id=e.pid AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')
   AND NOT EXISTS(SELECT FROM public.breakdowns WHERE asset_id=e.pid AND status IS DISTINCT FROM 'CLOSED')
   AND NOT EXISTS(SELECT FROM public.scheduled_maintenance WHERE asset_id=e.pid AND status IS DISTINCT FROM 'CLOSED')
   AND NOT EXISTS(SELECT FROM public.maintenance_reports WHERE asset_id=e.pid AND status IN ('NEW','UNDER_REVIEW'))
   AND NOT EXISTS(SELECT FROM public.preventive_package_assignments pa
     JOIN public.preventive_package_visits v ON v.assignment_id=pa.id
     LEFT JOIN public.preventive_package_visit_tasks vt ON vt.visit_id=v.id
     WHERE pa.asset_id=e.pid AND v.closed_at IS NULL AND (vt.task_id IS NULL OR vt.task_id<>ALL(w.ids)))
  ) AS valid
 FROM ${targets} JOIN ${work} ON w.pid=e.pid
 LEFT JOIN public.assets a ON a.id=e.pid LEFT JOIN public.lines l ON l.id=a.line_id`;
 const infra=`SELECT e.pid,e.code,a.id AS equipment_id
 FROM ${targets} JOIN ${work} ON w.pid=e.pid
 JOIN infrastructure.production_asset_links m ON m.production_id=e.pid AND m.stage='STAGED' AND m.model=e.model
 JOIN infrastructure.assets a ON a.id=m.equipment_id AND a.code=e.code
 JOIN infrastructure.locations l ON l.id=a.location_id AND l.name='Αεροστάσιο'
 JOIN infrastructure.utility_history_links h ON h.production_id=e.pid AND h.code=e.code
  AND h.system_code='U-SYS-001' AND h.serial_number=e.sn
 JOIN LATERAL (
   SELECT count(DISTINCT p.id) FILTER(WHERE kind='PM') pm,count(DISTINCT p.id) FILTER(WHERE kind='PP') pp,
     array_agg((x->>'production_task_id')::int ORDER BY (x->>'production_task_id')::int) ids
   FROM infrastructure.preventive_plans p CROSS JOIN LATERAL jsonb_array_elements(p.steps) x
   WHERE p.asset_id=a.id
 ) r ON r.pm=w.pm AND r.pp=w.pp AND r.ids=w.ids`;
 for(const restore of [false,true]){
  const op=restore?'down':'up';
  const sql=`DO $retire$
 DECLARE
  snapshot jsonb; links jsonb; changed jsonb;
 BEGIN
  SET LOCAL ROLE astircmms_user;
  PERFORM 1 FROM public.assets WHERE id IN (${ids}) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.maintenance_tasks WHERE asset_id IN (${ids}) ORDER BY id FOR SHARE NOWAIT;
  SELECT jsonb_object_agg(pid::text,revision) INTO snapshot FROM (${source}) s
   WHERE valid AND active=${!restore} HAVING count(*)=5;
  IF snapshot IS NULL THEN RAISE EXCEPTION 'AIR-095 Production identity, state or work changed'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  PERFORM 1 FROM infrastructure.production_asset_links WHERE production_id IN (${ids}) FOR SHARE NOWAIT;
  PERFORM 1 FROM infrastructure.assets WHERE id IN
   (SELECT equipment_id FROM infrastructure.production_asset_links WHERE production_id IN (${ids})) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM infrastructure.preventive_plans WHERE asset_id IN
   (SELECT equipment_id FROM infrastructure.production_asset_links WHERE production_id IN (${ids})) ORDER BY id FOR SHARE NOWAIT;
  SELECT jsonb_agg(to_jsonb(t)) INTO links FROM (${infra}) t HAVING count(*)=5;
  IF links IS NULL THEN RAISE EXCEPTION 'AIR-095 Utilities links or plans changed'; END IF;
  ${restore?`IF (SELECT count(*) FROM infrastructure.audit_events ev JOIN jsonb_array_elements(links) x
    ON ev.entity_id=(x->>'equipment_id')::uuid AND ev.changes->>'pid'=x->>'pid'
    AND ev.changes->>'revision'=snapshot->>(x->>'pid')
    WHERE ev.entity_type='air_retirement' AND ev.action='ARCHIVE' AND ev.changes->>'batch'='AIR-095')<>5
   THEN RAISE EXCEPTION 'AIR-095 missing receipt or modified asset'; END IF;`:
   `IF EXISTS(SELECT FROM infrastructure.audit_events WHERE entity_type='air_retirement' AND changes->>'batch'='AIR-095')
   THEN RAISE EXCEPTION 'AIR-095 already applied'; END IF;`}
  SET LOCAL ROLE astircmms_user;
  WITH updated AS (UPDATE public.assets SET active=${restore} WHERE id IN (${ids}) AND active=${!restore}
    RETURNING id,xmin::text AS revision,active)
  SELECT jsonb_object_agg(id::text,revision) INTO changed FROM updated WHERE active=${restore} HAVING count(*)=5;
  IF changed IS NULL THEN RAISE EXCEPTION 'AIR-095 expected five assets'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
  SELECT session_user::text,'air_retirement',(x->>'equipment_id')::uuid,'${restore?'RESTORE':'ARCHIVE'}',
   x||jsonb_build_object('batch','AIR-095','active_before',${!restore},'active_after',${restore},
    'revision',changed->>(x->>'pid')) FROM jsonb_array_elements(links) x;
 END $retire$;`;
  output('095_air_retire.'+op+'.sql',bundle(false,{title:'PROD NEW. AIR-095 '+op+' after backup. Active flag only. Excludes ID 28.',rotated:true,pre:previous,after:previous,sql}));
 }
 output('096_air_retire.verify.sql',`-- PROD NEW. Read only. Expect six OK after retirement.
WITH checked AS (${source})
SELECT CASE WHEN valid AND NOT active THEN 'OK' ELSE 'REVIEW' END flag,pid,code,model,active FROM checked
UNION ALL
SELECT CASE WHEN a.active AND btrim(a.serial_number::text)='0000' THEN 'OK' ELSE 'REVIEW' END,28,'Production',a.model,a.active
FROM (VALUES(28)) v(id) LEFT JOIN public.assets a ON a.id=v.id ORDER BY pid;`);
};
