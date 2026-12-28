// 7.5.2. The two vessels share a drain valve. Filter work is split by line,
// while the historical executions remain exclusively on Production #28.
module.exports=({previous,bundle,output,legacy,path})=>{
 const pairs=`(VALUES
   (1,'U-M-006','e19ce4fd-ddf5-4a93-bb92-85281563cbf5'::uuid,'U-M-004','1019/9.5363.40010',27),
   (2,'U-M-007','6a74abdd-ff4d-48ce-9392-b82e34d76073'::uuid,'U-M-005','ITJ669439',33)
 ) r(line,vessel,uid,dryer,sn,pid)`;
 const areas=`(VALUES
   (0,'Κοινή εξυδάτωση αεροφυλακίων','Κοινή βαλβίδα εξυδάτωσης · U-M-006 και U-M-007'),
   (1,'Φίλτρανση γραμμής 01','U-M-006 → AF2006P → KAESER TH-371-FE (U-M-004) → AF2006M'),
   (2,'Φίλτρανση γραμμής 02','U-M-007 → AF2006P → ATLAS COPCO FX21 (U-M-005) → AF2006M')
 ) z(line,label,bounds)`;
 const source=`SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO jobs
  FROM public.maintenance_tasks t WHERE t.asset_id=28 AND t.id IN (2505,2506,2507);
  IF jsonb_array_length(jobs) IS DISTINCT FROM 3
   OR (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=28)<>8
   OR EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id=28 AND deleted_at IS NULL
       AND status IS DISTINCT FROM 'Done' AND id NOT IN (2505,2506,2507))
   OR EXISTS(SELECT FROM public.breakdowns WHERE asset_id=28 AND status IS DISTINCT FROM 'CLOSED')
   OR EXISTS(SELECT FROM public.scheduled_maintenance WHERE asset_id=28 AND status IS DISTINCT FROM 'CLOSED')
   OR EXISTS(SELECT FROM public.maintenance_reports WHERE asset_id=28 AND status IN ('NEW','UNDER_REVIEW'))
   OR (SELECT count(*) FROM public.task_executions WHERE asset_id=28)<>3
   OR (SELECT count(*) FROM public.task_executions WHERE asset_id=28 AND task_id=2507)<>1
   OR EXISTS(SELECT FROM public.task_executions WHERE task_id IN (2505,2506))
   OR EXISTS(SELECT FROM public.attachments WHERE (entity_type='TASK' AND entity_id IN (2505,2506,2507))
        OR (entity_type='PREVENTIVE_VISIT' AND entity_id=21))
   OR EXISTS(SELECT FROM public.preventive_rule_attachment_links WHERE task_id IN (2505,2506,2507))
   OR (SELECT count(*) FROM public.preventive_package_assignments WHERE asset_id=28)<>1
   OR (SELECT count(*) FROM public.preventive_package_visits WHERE assignment_id=18)<>1
   OR (SELECT count(*) FROM public.preventive_package_visit_tasks WHERE visit_id=21 OR task_id IN (2505,2506,2507))<>2
   OR NOT EXISTS(SELECT FROM public.preventive_package_visits v
    JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
    JOIN public.preventive_packages p ON p.id=a.package_id
    WHERE v.id=21 AND a.id=18 AND p.id=21 AND a.asset_id=28 AND v.closed_at IS NULL
    AND v.cycle_due_date=DATE '2027-06-25' AND p.archived_at IS NULL AND p.interval_months=12
    AND coalesce(v.definition_snapshot->>'title',p.title)='ΕΤΗΣΙΑ ΠΡΟΛΗΠΤΙΚΗ ΣΥΝΤΗΡΗΣΗ ΦΙΛΤΡΑΝΣΗ ΠΕΠΙΕΣΜΕΝΟΥ ΑΕΡΑ'
    AND v.definition_snapshot->'tasks'=p.tasks AND jsonb_array_length(p.tasks)=2)
   OR (SELECT count(*) FROM public.maintenance_tasks t
    LEFT JOIN public.preventive_package_visit_tasks vt ON vt.task_id=t.id
    WHERE t.asset_id=28 AND t.status='Planned' AND t.impact='normal' AND t.breakdown_id IS NULL
     AND t.scheduled_maintenance_id IS NULL AND nullif(btrim(t.notes),'') IS NULL AND (
      (t.id=2507 AND t.duration_min=15 AND t.frequency_hours=480 AND vt.task_id IS NULL
       AND t.task='Έλεγχος σωστής λειτουργίας' AND t.unit='Βαλβίδες εξυδάτωσης'
       AND regexp_replace(btrim(t.section),'[[:space:]]+',' ','g')='ΣΥΣΤΗΜΑ ΕΞΥΔΑΤΩΣΗΣ'
       AND t.planned_start_at IS NULL AND t.due_date AT TIME ZONE 'Europe/Athens'=timestamp '2027-01-22 05:12:19.377')
      OR (t.id IN (2505,2506) AND t.task='Αντικατάσταση φίλτρου' AND t.section='ΦΙΛΤΡΑ ΑΕΡΟΣ'
       AND t.duration_min=50 AND t.frequency_hours IS NULL AND vt.visit_id=21 AND vt.task_order=t.id-2504
       AND t.unit=CASE t.id WHEN 2505 THEN 'Τελικό φίλτρο AF2006Μ 0,1μ/0,5ppm.' ELSE 'Προφίλτρο AF2006P 3μm' END
       AND t.planned_start_at AT TIME ZONE 'Europe/Athens'=timestamp '2027-07-25 08:00'+(t.id-2505)*interval '50 minutes'
       AND t.due_date AT TIME ZONE 'Europe/Athens'=timestamp '2027-07-25 08:50'+(t.id-2505)*interval '50 minutes'))
   )<>3 THEN RAISE EXCEPTION 'AIR-100 source work changed. Run 097 again.'; END IF;`;
 const lock=`SET LOCAL ROLE astircmms_user;
  PERFORM a.id ${legacy.replace('a.active','a.active=turn_off')} FOR UPDATE OF a NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unexpected Production #28 identity or state'; END IF;
  IF turn_off AND (SELECT count(*) FROM public.assets WHERE id IN (1,2,3,27,33) AND NOT active)<>5
   THEN RAISE EXCEPTION 'Complete AIR-095 and verify 096 first'; END IF;
  PERFORM 1 FROM public.maintenance_tasks WHERE asset_id=28 ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.preventive_package_assignments WHERE asset_id=28 FOR SHARE NOWAIT;
  PERFORM 1 FROM public.preventive_package_visits WHERE assignment_id=18 FOR SHARE NOWAIT;
  PERFORM 1 FROM public.preventive_package_visit_tasks WHERE visit_id=21 FOR SHARE NOWAIT;
  PERFORM 1 FROM public.preventive_packages WHERE id=21 FOR SHARE NOWAIT;
  ${source}
  SET LOCAL ROLE astir_infra_owner;
  SELECT s.id,l.id INTO STRICT sid,lid ${path} FOR UPDATE OF s NOWAIT;
  PERFORM 1 FROM infrastructure.assets WHERE code IN ('U-M-004','U-M-005','U-M-006','U-M-007') ORDER BY id FOR UPDATE NOWAIT;
  IF EXISTS(SELECT FROM infrastructure.production_asset_links WHERE production_id=28)
   OR (SELECT count(*) FROM ${pairs}
    JOIN infrastructure.assets a ON a.id=r.uid AND a.code=r.vessel
    JOIN infrastructure.assets d ON d.code=r.dryer AND d.serial_number=r.sn
    JOIN infrastructure.production_asset_links m ON m.equipment_id=d.id AND m.production_id=r.pid
    WHERE a.system_id=sid AND d.system_id=sid AND a.location_id=lid AND d.location_id=lid
     AND a.kind='EQUIPMENT' AND d.kind='EQUIPMENT' AND a.archived_at IS NULL AND d.archived_at IS NULL
     AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_type='receiver_staging'
       AND e.entity_id=a.id AND e.action='CREATE' AND e.changes->>'batch'='AIR-098'))<>2
   THEN RAISE EXCEPTION 'Receiver or dryer mismatch'; END IF;`;
 const capture=`SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) INTO saved FROM infrastructure.assets a WHERE a.id=ANY(zones);
  SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO plans FROM infrastructure.preventive_plans p WHERE p.asset_id=ANY(zones);`;
 const up=`IF EXISTS(SELECT FROM jsonb_array_elements(jobs) t WHERE t->>'deleted_at' IS NOT NULL)
   OR EXISTS(SELECT FROM infrastructure.audit_events WHERE changes->>'batch'='AIR-100')
   OR EXISTS(SELECT FROM infrastructure.assets a JOIN ${areas} ON infrastructure.name_key(a.name)=infrastructure.name_key(z.label)
    WHERE a.system_id=sid AND a.location_id=lid AND a.archived_at IS NULL)
   THEN RAISE EXCEPTION 'Prior import, deleted task or duplicate area'; END IF;
  FOR rec IN SELECT * FROM ${areas} ORDER BY line LOOP
   INSERT INTO infrastructure.assets(system_id,location_id,kind,name,bounds,description)
    VALUES(sid,lid,'AREA',rec.label,rec.bounds,CASE WHEN rec.line=0 THEN 'Κοινό ιστορικό αεροφυλακίων · Production #28'
     ELSE 'Προφίλτρο πριν από τον ξηραντή και τελικό φίλτρο μετά τον ξηραντή.' END)
    RETURNING id INTO aid;
   zones:=array_append(zones,aid);
   IF rec.line=0 THEN
    INSERT INTO infrastructure.preventive_plans(id,asset_id,kind,title,frequency_hours,first_due,due,steps)
    VALUES(gen_random_uuid(),aid,'PM','Έλεγχος κοινής βαλβίδας εξυδάτωσης',480,'2027-01-22','2027-01-22',
     jsonb_build_array(jsonb_build_object('title',jobs->2->>'task','minutes',15,'section',jobs->2->>'section',
     'unit',jobs->2->>'unit','impact','normal','end','05:12:19.377','production_task_id',2507,'legacy_group',28)));
   ELSE
    INSERT INTO infrastructure.preventive_plans(id,asset_id,kind,title,months,first_due,due,steps)
    SELECT gen_random_uuid(),aid,'PP','Ετήσια συντήρηση · '||rec.label,12,'2027-07-25','2027-07-25',
      jsonb_agg(jsonb_build_object('title',CASE i WHEN 0 THEN 'Αντικατάσταση τελικού φίλτρου AF2006M'
       ELSE 'Αντικατάσταση προφίλτρου AF2006P' END,'minutes',25,'section',jobs->i->>'section',
       'unit',jobs->i->>'unit','impact','normal','production_task_id',2505+i,'production_visit_id',21,
       'production_cycle_due','2027-06-25','line',rec.line,
       'start',time '08:00'+interval '50 minutes'*i+interval '25 minutes'*(rec.line-1),
       'end',time '08:00'+interval '50 minutes'*i+interval '25 minutes'*rec.line) ORDER BY i)
      FROM generate_series(0,1) i;
   END IF;
  END LOOP;
  ${capture}
  IF jsonb_array_length(plans) IS DISTINCT FROM 3 OR (SELECT sum((x->>'minutes')::int)
    FROM jsonb_array_elements(plans) p,jsonb_array_elements(p->'steps') x)<>115
   THEN RAISE EXCEPTION 'Expected 3 plans and 115 minutes'; END IF;`;
 const down=`SELECT changes INTO STRICT receipt FROM infrastructure.audit_events
   WHERE entity_type='air_lines' AND action='CREATE' AND changes->>'batch'='AIR-100';
  SELECT array_agg((a->>'id')::uuid) INTO zones FROM jsonb_array_elements(receipt->'areas') a;
  PERFORM 1 FROM infrastructure.assets WHERE id=ANY(zones) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM infrastructure.preventive_plans WHERE asset_id=ANY(zones) ORDER BY id FOR UPDATE NOWAIT;
  ${capture}
  IF plans IS DISTINCT FROM receipt->'plans' OR saved IS DISTINCT FROM receipt->'areas'
   OR jobs IS DISTINCT FROM receipt->'marked'
   OR EXISTS(SELECT FROM infrastructure.assets WHERE area_id=ANY(zones))
   OR EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id=ANY(zones))
   OR EXISTS(SELECT FROM infrastructure.breakdowns WHERE asset_id=ANY(zones))
   OR EXISTS(SELECT FROM infrastructure.asset_profiles WHERE asset_id=ANY(zones))
   OR EXISTS(SELECT FROM infrastructure.preventive_visits WHERE plan_id IN
      (SELECT id FROM infrastructure.preventive_plans WHERE asset_id=ANY(zones)))
   THEN RAISE EXCEPTION 'AIR-100 changed or in use. Stop rollback.'; END IF;
  DELETE FROM infrastructure.preventive_plans WHERE asset_id=ANY(zones);
  UPDATE infrastructure.assets SET archived_at=clock_timestamp() WHERE id=ANY(zones);`;
 for(const restore of [false,true]){
  const op=restore?'down':'up';
  const sql=`DO $lines$
 DECLARE turn_off boolean:=${!restore}; sid uuid; lid uuid; aid uuid; zones uuid[]; rec record;
  jobs jsonb; plans jsonb; saved jsonb; receipt jsonb; marked jsonb; n int;
 BEGIN
  SET LOCAL TIME ZONE 'UTC';
  ${lock}
  ${restore?down:up}
  SET LOCAL ROLE astircmms_user;
  UPDATE public.maintenance_tasks SET deleted_at=CASE WHEN turn_off THEN transaction_timestamp() END
    WHERE asset_id=28 AND id IN (2505,2506,2507) AND (deleted_at IS NULL)=turn_off;
  GET DIAGNOSTICS n=ROW_COUNT;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO marked FROM public.maintenance_tasks t WHERE t.asset_id=28 AND t.id IN (2505,2506,2507);
  IF n<>3 OR (NOT turn_off AND marked IS DISTINCT FROM receipt->'source')
   OR (turn_off AND (SELECT jsonb_agg(t||jsonb_build_object('deleted_at',NULL) ORDER BY t->>'id')
     FROM jsonb_array_elements(marked) t WHERE t->>'deleted_at' IS NOT NULL) IS DISTINCT FROM jobs)
   THEN RAISE EXCEPTION 'Unexpected Production changes'; END IF;
  UPDATE public.assets SET active=NOT turn_off WHERE id=28 AND active=turn_off;
  IF NOT FOUND THEN RAISE EXCEPTION 'Production state changed'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
    SELECT session_user::text,'preventive_plans',(p->>'id')::uuid,'${restore?'ARCHIVE':'CREATE'}',
     jsonb_build_object('batch','AIR-100','${restore?'before':'after'}',p) FROM jsonb_array_elements(plans) p;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
    VALUES(session_user::text,'air_lines',zones[1],'${restore?'RESTORE':'CREATE'}',
     jsonb_build_object('batch','AIR-100','production_id',28,'source',jobs,'marked',marked,'plans',plans,'areas',saved));
 END $lines$;`;
  output('100_air_lines.'+op+'.sql',bundle(false,{title:'PROD NEW. AIR-100 '+op+' after backup. Group 28 only',rotated:true,pre:previous,after:previous,sql}));
 }
 output('101_air_lines.production.sql',`-- PROD NEW. Read only. Expect OK.
 SELECT CASE WHEN EXISTS(SELECT 1 ${legacy.replace('a.active','NOT a.active')})
  AND NOT EXISTS(SELECT FROM public.assets WHERE id IN (1,2,3,27,33) AND active)
  AND (SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=28 AND id IN (2505,2506,2507) AND deleted_at IS NOT NULL)=3
  AND NOT EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id=28 AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')
  AND (SELECT count(*) FROM public.task_executions WHERE asset_id=28)=3
  THEN 'OK' ELSE 'REVIEW' END AS flag,
  (SELECT count(*) FROM public.task_executions WHERE asset_id=28) AS retained_executions,
  (SELECT count(*) FROM public.assets WHERE id IN (1,2,3,27,28,33) AND active) AS remaining_active;`);
 output('101_air_lines.infrastructure.sql',`-- INFRASTRUCTURE. Read only. Three OK before any work or assignments.
 SELECT CASE WHEN a.archived_at IS NULL AND a.bounds=z.bounds AND p.steps IS NOT NULL
   AND EXISTS(SELECT FROM infrastructure.audit_events e WHERE e.entity_id=p.id AND e.entity_type='preventive_plans'
     AND e.changes->>'batch'='AIR-100' AND e.changes->'after'=to_jsonb(p))
   AND (SELECT sum((x->>'minutes')::int) FROM jsonb_array_elements(p.steps) x)=CASE WHEN z.line=0 THEN 15 ELSE 50 END
   THEN 'OK' ELSE 'REVIEW' END flag,a.code,z.label,p.kind,p.due,p.frequency_hours,p.months,
   jsonb_array_length(p.steps) steps,(SELECT sum((x->>'minutes')::int) FROM jsonb_array_elements(p.steps) x) minutes
 FROM ${areas} LEFT JOIN infrastructure.assets a ON a.name=z.label AND a.archived_at IS NULL
  AND (a.system_id,a.location_id) IN (SELECT s.id,l.id ${path})
 LEFT JOIN infrastructure.preventive_plans p ON p.asset_id=a.id ORDER BY z.line;`);
};
