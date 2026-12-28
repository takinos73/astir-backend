// The legacy receiver group is not an individual vessel. Never join its
// history to both equipment IDs or use the editable placeholder as a key.
module.exports=({previous,bundle,output})=>{
 const legacy=`FROM public.assets a JOIN public.lines l ON l.id=a.line_id
 WHERE a.id=28 AND a.active AND btrim(a.model)='ΑΕΡΟΦΥΛΑΚΙΑ'
 AND btrim(a.serial_number::text)='0000' AND upper(btrim(l.name))='AIR STATION'`;
 output('097_receivers.review.sql',`-- PROD NEW. Read only. Inspect the 3 pending jobs before allocating any work.
WITH source AS (SELECT a.id ${legacy}), jobs AS (
 SELECT t.id,t.task,t.section,t.unit,t.status,t.impact,t.duration_min,t.frequency_hours,
   t.planned_start_at AT TIME ZONE 'Europe/Athens' AS starts,t.due_date AT TIME ZONE 'Europe/Athens' AS due,
   t.breakdown_id,t.scheduled_maintenance_id, nullif(btrim(t.notes),'') IS NOT NULL AS notes_present,
   (SELECT count(*) FROM public.attachments f WHERE f.entity_type='TASK' AND f.entity_id=t.id) task_files,
   (SELECT count(*) FROM public.preventive_rule_attachment_links r WHERE r.task_id=t.id) shared_files,
   (SELECT count(*) FROM public.task_executions x WHERE x.task_id=t.id) executions,
   pa.package_id,v.assignment_id,v.id visit_id,vt.task_order,v.cycle_due_date,v.closed_at,
   coalesce(v.definition_snapshot->>'title',p.title) package_title,p.interval_months,
   v.definition_snapshot->'tasks' IS DISTINCT FROM p.tasks AS template_changed,
   (SELECT count(*) FROM public.attachments f WHERE f.entity_type='PREVENTIVE_VISIT' AND f.entity_id=v.id) visit_files
 FROM source s JOIN public.maintenance_tasks t ON t.asset_id=s.id
 LEFT JOIN public.preventive_package_visit_tasks vt ON vt.task_id=t.id
 LEFT JOIN public.preventive_package_visits v ON v.id=vt.visit_id
 LEFT JOIN public.preventive_package_assignments pa ON pa.id=v.assignment_id AND pa.asset_id=s.id
 LEFT JOIN public.preventive_packages p ON p.id=pa.package_id
 WHERE t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done'
)
SELECT CASE WHEN (SELECT count(*) FROM source)=1 AND (SELECT count(*) FROM jobs)=3
 AND (SELECT count(DISTINCT id) FROM jobs)=3 AND (SELECT count(*) FROM public.task_executions WHERE asset_id=28)=3
 AND (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=28)=8
 THEN 'OK' ELSE 'REVIEW' END AS inventory,j.*
 FROM (VALUES(1)) sentinel(n) LEFT JOIN jobs j ON true ORDER BY j.visit_id NULLS FIRST,j.task_order,j.id;`);
 const expected=`(VALUES ('Αεροφυλάκιο 01','AIR-REC-01'),('Αεροφυλάκιο 02','AIR-REC-02')) r(label,sn)`;
 const path=`FROM infrastructure.systems s JOIN infrastructure.categories c ON c.id=s.category_id
 JOIN infrastructure.system_locations m ON m.active_system_id=s.id
 JOIN infrastructure.locations l ON l.id=m.active_location_id
 WHERE s.code='U-SYS-001' AND c.code='UTILITIES' AND l.name='Αεροστάσιο'
 AND s.archived_at IS NULL AND c.archived_at IS NULL AND l.archived_at IS NULL`;
 const verify=`SELECT CASE WHEN a.name=r.label AND a.archived_at IS NULL AND a.kind='EQUIPMENT'
  AND a.equipment_type='Δοχείο πίεσης' AND (a.system_id,a.location_id) IN (SELECT s.id,l.id ${path})
  AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_type='receiver_staging'
   AND e.entity_id=a.id AND e.action='CREATE' AND e.changes->>'batch'='AIR-098' AND e.changes->'asset'=to_jsonb(a))
  AND NOT EXISTS(SELECT FROM infrastructure.production_asset_links WHERE equipment_id=a.id OR production_id=28)
  THEN 'OK' ELSE 'REVIEW' END AS flag,a.id,a.code,r.label,r.sn
 FROM ${expected} LEFT JOIN infrastructure.assets a ON a.serial_number=r.sn ORDER BY r.sn`;
 output('099_receivers.verify.sql','-- INFRASTRUCTURE inspector. Two OK immediately after 098 and before edits.\n'+verify+';');
 const create=`
  SET LOCAL ROLE astircmms_user;
  PERFORM a.id ${legacy} FOR SHARE OF a NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Legacy receiver group changed'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  SELECT s.id,l.id INTO STRICT sid,lid ${path} FOR UPDATE OF s NOWAIT;
  IF EXISTS(SELECT FROM infrastructure.production_asset_links WHERE production_id=28)
   OR EXISTS(SELECT FROM infrastructure.audit_events WHERE entity_type='receiver_staging' AND changes->>'batch'='AIR-098')
   OR EXISTS(SELECT FROM infrastructure.assets a JOIN ${expected} ON
    infrastructure.name_key(a.serial_number)=infrastructure.name_key(r.sn)
    OR (a.system_id=sid AND infrastructure.name_key(a.name)=infrastructure.name_key(r.label)))
   OR EXISTS(SELECT FROM infrastructure.assets WHERE system_id=sid AND location_id=lid AND archived_at IS NULL
    AND (name ILIKE '%αεροφυλ%' OR name ILIKE '%receiver%' OR equipment_type='Δοχείο πίεσης'))
  THEN RAISE EXCEPTION 'Existing vessel, link or prior AIR-098 batch. Review before staging.'; END IF;
  FOR rec IN SELECT * FROM ${expected} ORDER BY sn LOOP
   INSERT INTO infrastructure.assets(system_id,location_id,kind,name,equipment_type,serial_number,description)
   VALUES(sid,lid,'EQUIPMENT',rec.label,'Δοχείο πίεσης',rec.sn,
    'Δοχείο πεπιεσμένου αέρα πριν από τους ξηραντές. Προσωρινό εσωτερικό αναγνωριστικό '||rec.sn||'. Εκκρεμεί επιβεβαίωση εργοστασιακού S/N.')
   RETURNING * INTO saved;
   INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
    VALUES(session_user::text,'receiver_staging',saved.id,'CREATE',
     jsonb_build_object('batch','AIR-098','legacy_group',28,'asset',to_jsonb(saved)));
   RAISE NOTICE '% -> %',rec.sn,saved.code;
  END LOOP;
  IF (SELECT count(*) FROM (${verify}) checked WHERE flag='OK')<>2 THEN RAISE EXCEPTION 'Invalid receiver staging'; END IF;`;
 const undo=`
  FOR rec IN SELECT a.id,e.changes FROM infrastructure.audit_events e
   JOIN infrastructure.assets a ON a.id=e.entity_id
   WHERE e.entity_type='receiver_staging' AND e.action='CREATE' AND e.changes->>'batch'='AIR-098'
    AND e.changes->'asset'=to_jsonb(a) AND a.archived_at IS NULL ORDER BY a.id FOR UPDATE OF a NOWAIT LOOP
   IF EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id=rec.id)
    OR EXISTS(SELECT FROM infrastructure.preventive_plans WHERE asset_id=rec.id)
    OR EXISTS(SELECT FROM infrastructure.breakdowns WHERE asset_id=rec.id)
    OR EXISTS(SELECT FROM infrastructure.asset_profiles WHERE asset_id=rec.id)
    OR EXISTS(SELECT FROM infrastructure.production_asset_links WHERE equipment_id=rec.id)
   THEN RAISE EXCEPTION 'Receiver in use'; END IF;
   UPDATE infrastructure.assets SET archived_at=clock_timestamp() WHERE id=rec.id;
   n:=n+1;
  END LOOP;
  IF n<>2 THEN RAISE EXCEPTION 'Expected two unchanged receivers'; END IF;`;
 for(const [op,body] of [['up',create],['down',undo]])output('098_receivers.'+op+'.sql',
  bundle(false,{title:'PROD NEW. AIR-098 '+op+' two receivers only. No work transfer',rotated:true,pre:previous,after:previous,
   sql:`DO $receivers$
 DECLARE sid uuid; lid uuid; rec record; saved infrastructure.assets%ROWTYPE; n int:=0;
 BEGIN
  PERFORM pg_advisory_xact_lock(7208098);${body}
 END $receivers$;`}));
 require('./air-lines.cjs')({previous,bundle,output,legacy,path});
};
