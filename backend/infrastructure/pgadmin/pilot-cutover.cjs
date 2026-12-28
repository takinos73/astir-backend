// One pilot only. Never hand a runtime user access to both schemas.
module.exports=({bundle,output,previous,id,preview,target})=>{
 const ids='1371,1376,2498,2356,2422,2423,2424,2425,2426';
 const start=`DO $pilot$
 DECLARE
  aid constant uuid:='${id}';
  zone_before text:=current_setting('TimeZone');
  snapshot jsonb;
  batch jsonb;
  saved jsonb;
  plan record;
  failures text;
  checklist jsonb;
  n int;
 BEGIN
  SET LOCAL TIME ZONE 'UTC';
  SET LOCAL ROLE astircmms_user;
  PERFORM 1 FROM public.assets WHERE id=3 FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.preventive_package_assignments WHERE id=13 FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.preventive_packages WHERE id=16 FOR SHARE NOWAIT;
  PERFORM 1 FROM public.preventive_package_visits WHERE id=11 FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.preventive_package_visit_tasks WHERE visit_id=11 FOR SHARE NOWAIT;
  PERFORM 1 FROM public.maintenance_tasks WHERE asset_id=3 ORDER BY id FOR UPDATE NOWAIT;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO snapshot FROM public.maintenance_tasks t
    WHERE t.asset_id=3 AND t.id IN (${ids});
  SET LOCAL ROLE astir_infra_owner;
  PERFORM 1 FROM infrastructure.assets WHERE id=aid FOR UPDATE NOWAIT;
  PERFORM 1 FROM infrastructure.production_asset_links WHERE equipment_id=aid AND production_id=3 FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing link'; END IF;`;
 const sourceCheck=`SELECT jsonb_agg(to_jsonb(r)) INTO batch FROM (
 ${preview}
 ) r;
 IF jsonb_array_length(batch) IS DISTINCT FROM 5 OR EXISTS(
   SELECT FROM jsonb_array_elements(batch) r WHERE r->>'flag' IS DISTINCT FROM 'OK'
    OR EXISTS(SELECT FROM jsonb_array_elements(r->'source_details') d
      WHERE d->>'impact' IS DISTINCT FROM 'normal' OR d->>'notes_present'<>'false'
        OR d->>'shared_files'<>'0' OR d->>'task_files'<>'0'))
 THEN RAISE EXCEPTION 'Source changed or additional task details. Repeat 084.'; END IF;
 IF (SELECT array_agg(task_id::int ORDER BY task_order) FROM public.preventive_package_visit_tasks WHERE visit_id=11)
    IS DISTINCT FROM ARRAY[2422,2423,2424,2425,2426]
   OR EXISTS(SELECT FROM public.maintenance_tasks WHERE id BETWEEN 2422 AND 2426
    AND (planned_start_at IS NULL OR due_date-planned_start_at<>duration_min*interval '1 minute'
      OR (planned_start_at AT TIME ZONE 'Europe/Athens')::time IS DISTINCT FROM
        (ARRAY[time '08:00',time '09:00',time '09:30',time '10:15',time '10:20'])[id-2421]
      OR (planned_start_at AT TIME ZONE 'Europe/Athens')::date<>date '2027-11-13'))
 THEN RAISE EXCEPTION 'Review PP schedule'; END IF;`;
 const checkTarget=`SELECT string_agg(name,', ') INTO failures FROM (
 ${target.replace("e.changes->'after'=to_jsonb(m)", "(e.changes->'after')-'created_at'=to_jsonb(m)-'created_at' AND (e.changes->'after'->>'created_at')::timestamptz=m.created_at")}
 ) r WHERE flag<>'OK';
 IF failures IS NOT NULL THEN RAISE EXCEPTION 'Target changed. Repeat 084. %', failures; END IF;`;
 const current=`SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO saved
  FROM infrastructure.preventive_plans p WHERE p.asset_id=aid;`;
 const applied=`entity_type='production_asset_links' AND entity_id=aid AND changes->>'batch'='DSDX-087'`;
 const up=`${start}
  ${checkTarget}
  IF EXISTS(SELECT FROM infrastructure.audit_events WHERE ${applied})
  THEN RAISE EXCEPTION 'Pilot already attempted successfully'; END IF;
  SET LOCAL ROLE astircmms_user;
  ${sourceCheck}
  UPDATE public.maintenance_tasks SET deleted_at=transaction_timestamp()
    WHERE asset_id=3 AND id IN (${ids}) AND status='Planned' AND deleted_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>9 OR EXISTS(SELECT FROM public.maintenance_tasks WHERE asset_id=3 AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')
    OR snapshot IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(t)||jsonb_build_object('deleted_at',NULL) ORDER BY t.id)
       FROM public.maintenance_tasks t WHERE t.asset_id=3 AND t.id IN (${ids}) AND t.deleted_at=transaction_timestamp())
  THEN RAISE EXCEPTION 'Unexpected Production changes'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  FOR plan IN SELECT * FROM jsonb_to_recordset(batch) AS x(kind text,title text,due date,
    frequency_hours int,months int,steps jsonb,source_details jsonb)
  LOOP
   SELECT jsonb_agg(step||jsonb_build_object('production_task_id',detail->'id',
     'section',detail->'section','unit',detail->'unit','impact',detail->'impact',
     'start',split_part(detail->>'start','T',2),'end',split_part(detail->>'due','T',2)) ORDER BY ord)
    INTO checklist FROM jsonb_array_elements(plan.steps) WITH ORDINALITY s(step,ord)
     JOIN jsonb_array_elements(plan.source_details) WITH ORDINALITY d(detail,ord) USING(ord);
   INSERT INTO infrastructure.preventive_plans(id,asset_id,kind,title,months,frequency_hours,first_due,due,steps)
    VALUES(gen_random_uuid(),aid,plan.kind,plan.title,plan.months,plan.frequency_hours,plan.due,plan.due,checklist);
  END LOOP;
  ${current}
  IF jsonb_array_length(saved) IS DISTINCT FROM 5 OR
   (SELECT count(DISTINCT step->>'production_task_id') FROM jsonb_array_elements(saved) p,
    jsonb_array_elements(p->'steps') step)<>9 THEN RAISE EXCEPTION 'Incomplete pilot'; END IF;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   SELECT session_user::text,'preventive_plans',(p->>'id')::uuid,'CREATE',
    jsonb_build_object('op','IMPORT','batch','DSDX-087','after',p) FROM jsonb_array_elements(saved) p;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   VALUES(session_user::text,'production_asset_links',aid,'UPDATE',
    jsonb_build_object('batch','DSDX-087','plans',saved,'source',snapshot,'marked',transaction_timestamp(),
      'equipment',(SELECT to_jsonb(a) FROM infrastructure.assets a WHERE a.id=aid)));
  PERFORM set_config('TimeZone',zone_before,true);
 END $pilot$;`;
 const down=`${start}
  PERFORM 1 FROM infrastructure.preventive_plans WHERE asset_id=aid FOR UPDATE NOWAIT;
  ${current}
  SELECT changes INTO STRICT batch FROM infrastructure.audit_events WHERE ${applied} AND action='UPDATE';
  IF saved IS DISTINCT FROM batch->'plans' OR jsonb_array_length(saved)<>5
    OR (SELECT to_jsonb(a) FROM infrastructure.assets a WHERE a.id=aid) IS DISTINCT FROM batch->'equipment'
    OR EXISTS(SELECT FROM infrastructure.preventive_visits v JOIN infrastructure.preventive_plans p ON p.id=v.plan_id WHERE p.asset_id=aid)
    OR EXISTS(SELECT FROM jsonb_array_elements(snapshot) t WHERE t->'deleted_at' IS DISTINCT FROM batch->'marked')
    OR (SELECT jsonb_agg(t||jsonb_build_object('deleted_at',NULL) ORDER BY (t->>'id')::bigint)
        FROM jsonb_array_elements(snapshot) t) IS DISTINCT FROM batch->'source'
  THEN RAISE EXCEPTION 'Work changed. Stop rollback.'; END IF;
  SET LOCAL ROLE astircmms_user;
  UPDATE public.maintenance_tasks SET deleted_at=NULL WHERE asset_id=3 AND id IN (${ids});
  ${sourceCheck}
  SET LOCAL ROLE astir_infra_owner;
  DELETE FROM infrastructure.preventive_plans WHERE asset_id=aid;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>5 THEN RAISE EXCEPTION 'Rollback count mismatch'; END IF;
  ${checkTarget}
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   SELECT session_user::text,'preventive_plans',(p->>'id')::uuid,'ARCHIVE',
    jsonb_build_object('op','UNDO_IMPORT','batch','DSDX-087','before',p) FROM jsonb_array_elements(saved) p;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
   VALUES(session_user::text,'production_asset_links',aid,'RESTORE',jsonb_build_object('batch','DSDX-087'));
  PERFORM set_config('TimeZone',zone_before,true);
 END $pilot$;`;
 for(const [op,sql] of [['up',up],['down',down]])output('087_dsdx243.'+op+'.sql',
  bundle(false,{title:'PROD NEW. DSDX 243 pilot '+op+'. Run only after backup and review.',rotated:true,pre:previous,after:previous,sql}));
};
