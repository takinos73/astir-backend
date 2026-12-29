-- 7.6.3 | astircmms / PROD NEW | Fresh Query Tool, Auto-commit ON.
-- Run the whole DO. CHECK is the default. Change only the mode literal to APPLY
-- during a quiet window. VERIFY after APPLY. UNDO only before any new work.
-- CHECK uses the same transient membership and row locks but writes no CMMS data.
DO $gas$
DECLARE
 mode_name constant text := 'APPLY';
 batch constant text := 'GAS-110';
 cycle_day constant date := DATE '2027-01-16';
 original boolean := mode_name IN ('CHECK','APPLY');
 sid uuid;
 plan_id_new uuid;
 package_title text;
 coverage jsonb;
 checklist jsonb;
 jobs jsonb;
 post_jobs jsonb;
 snapshot jsonb;
 receipt jsonb;
 n integer;
 failures text;
BEGIN
 PERFORM pg_catalog.set_config('search_path','pg_catalog',true);
 SET LOCAL TIME ZONE 'UTC';
 SET LOCAL lock_timeout='2s';
 IF mode_name NOT IN ('CHECK','APPLY','VERIFY','UNDO')
  OR current_database()<>'astircmms' OR session_user<>'astir_cmms_prod' OR current_user<>'astircmms_user'
  OR pg_has_role(session_user,'astir_infra_owner','SET,USAGE')
  OR EXISTS(SELECT FROM pg_auth_members WHERE roleid='astir_infra_owner'::regrole
    AND member=current_user::regrole AND grantor=current_user::regrole)
  OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='infrastructure'
    AND nspowner='astir_infra_owner'::regrole AND obj_description(oid,'pg_namespace')='ASTIR CMMS registry 001')
 THEN RAISE EXCEPTION 'Unexpected database, role, schema or mode'; END IF;

 PERFORM 1 FROM public.assets WHERE id=49 AND serial_number='nGas' AND model='Δικτυο Φ.Α'
  AND active=original FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unexpected #49 identity or active state'; END IF;
 PERFORM 1 FROM public.maintenance_tasks WHERE asset_id=49 ORDER BY id FOR UPDATE NOWAIT;
 PERFORM 1 FROM public.preventive_package_assignments WHERE asset_id=49 FOR UPDATE NOWAIT;
 PERFORM 1 FROM public.preventive_package_visits WHERE assignment_id=19 FOR UPDATE NOWAIT;
 PERFORM 1 FROM public.preventive_package_visit_tasks WHERE visit_id IN (22,24,25) FOR SHARE NOWAIT;
 PERFORM 1 FROM public.preventive_packages WHERE id=22 FOR SHARE NOWAIT;
 SELECT string_agg(format('%s expected %s got %s',check_name,expected,actual),', ' ORDER BY check_name)
 INTO failures FROM (VALUES
   ('serial matches',1,(SELECT count(*) FROM public.assets WHERE lower(btrim(serial_number::text))='ngas')),
   ('asset assignments',1,(SELECT count(*) FROM public.preventive_package_assignments WHERE asset_id=49)),
   ('assignment 19 visits',3,(SELECT count(*) FROM public.preventive_package_visits WHERE assignment_id=19)),
   ('PP0022 visit history',3,(SELECT count(*) FROM public.preventive_package_visits v
     JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
     JOIN (VALUES (22,DATE '2026-11-27',true),(24,DATE '2026-12-27',true),
                  (25,DATE '2027-01-16',false)) expected_visit(id,due,closed)
       ON v.id=expected_visit.id AND v.cycle_due_date=expected_visit.due
       AND (v.closed_at IS NOT NULL)=expected_visit.closed
     WHERE a.id=19 AND a.asset_id=49 AND a.package_id=22
       AND (SELECT count(*) FROM public.preventive_package_visit_tasks x WHERE x.visit_id=v.id)=6)),
   ('visit and task links',12,(SELECT count(*) FROM public.preventive_package_visit_tasks WHERE visit_id IN (24,25) OR task_id BETWEEN 2635 AND 2646)),
   ('breakdowns',0,(SELECT count(*) FROM public.breakdowns WHERE asset_id=49)),
   ('scheduled maintenance',0,(SELECT count(*) FROM public.scheduled_maintenance WHERE asset_id=49)),
   ('open reports',0,(SELECT count(*) FROM public.maintenance_reports WHERE asset_id=49 AND status IN ('NEW','UNDER_REVIEW'))),
   ('other pending tasks',0,(SELECT count(*) FROM public.maintenance_tasks WHERE asset_id=49 AND id NOT BETWEEN 2641 AND 2646
   AND deleted_at IS NULL AND status IS DISTINCT FROM 'Done')),
   ('asset executions',12,(SELECT count(*) FROM public.task_executions WHERE asset_id=49)),
   ('pending step executions',0,(SELECT count(*) FROM public.task_executions WHERE task_id BETWEEN 2641 AND 2646)),
   ('visit 24 attachments',1,(SELECT count(*) FROM public.attachments WHERE entity_type='PREVENTIVE_VISIT' AND entity_id=24)),
   ('pending attachments',0,(SELECT count(*) FROM public.attachments WHERE (entity_type='PREVENTIVE_VISIT' AND entity_id=25)
     OR (entity_type='TASK' AND entity_id BETWEEN 2641 AND 2646))),
   ('shared files',0,(SELECT count(*) FROM public.preventive_rule_attachment_links WHERE task_id BETWEEN 2641 AND 2646))
 ) AS checks(check_name,expected,actual)
 WHERE actual<>expected;
 IF failures IS NOT NULL THEN RAISE EXCEPTION 'GAS-110 stopped. %',failures; END IF;
 IF to_regclass('public.mobile_pilot_existing_work') IS NOT NULL THEN
  EXECUTE 'SELECT count(*) FROM public.mobile_pilot_existing_work WHERE task_id BETWEEN 2641 AND 2646
    AND completed_at IS NULL AND invalidated_at IS NULL' INTO n;
  IF n<>0 THEN RAISE EXCEPTION 'Active mobile work'; END IF;
 END IF;
 SELECT p.title INTO STRICT package_title FROM public.preventive_packages p
 JOIN public.preventive_package_assignments a ON a.package_id=p.id
 JOIN public.preventive_package_visits v ON v.assignment_id=a.id
 JOIN public.preventive_package_visits h ON h.assignment_id=a.id
 WHERE p.id=22 AND a.id=19 AND a.asset_id=49 AND p.archived_at IS NULL AND p.interval_months=1
 AND a.next_due_date=cycle_day AND v.id=25 AND v.closed_at IS NULL AND v.cycle_due_date=cycle_day
 AND h.id=24 AND h.closed_at IS NOT NULL AND h.cycle_due_date=DATE '2026-12-27'
 AND v.definition_snapshot->'tasks'=p.tasks AND h.definition_snapshot->'tasks'=p.tasks
 AND jsonb_array_length(p.tasks)=6;
 SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO jobs
 FROM public.maintenance_tasks t JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 JOIN public.maintenance_tasks old ON old.id=t.id-6 AND old.asset_id=49
 JOIN public.preventive_package_visit_tasks prev ON prev.task_id=old.id AND prev.visit_id=24
 WHERE t.asset_id=49 AND t.id BETWEEN 2641 AND 2646 AND x.visit_id=25 AND x.task_order=t.id-2640
 AND prev.task_order=x.task_order AND old.status='Done' AND old.deleted_at IS NULL
 AND (SELECT count(*) FROM public.task_executions WHERE task_id=old.id AND asset_id=49)=1
 AND (t.task,t.section,t.unit,t.impact,t.duration_min) IS NOT DISTINCT FROM
     (old.task,old.section,old.unit,old.impact,old.duration_min)
 AND t.status='Planned' AND (t.deleted_at IS NULL)=original AND t.impact='safety'
 AND t.breakdown_id IS NULL AND t.scheduled_maintenance_id IS NULL AND t.frequency_hours IS NULL
 AND nullif(btrim(t.notes),'') IS NULL
 AND t.duration_min=(ARRAY[10,15,15,10,30,15])[t.id-2640]
 AND t.planned_start_at AT TIME ZONE 'Europe/Athens'=cycle_day+time '09:00'
   +interval '1 minute'*(ARRAY[0,10,25,40,50,80])[t.id-2640]
 AND t.due_date=t.planned_start_at+interval '1 minute'*t.duration_min;
 IF jsonb_array_length(jobs) IS DISTINCT FROM 6 THEN RAISE EXCEPTION 'Visit 25 no longer matches six SAFETY steps'; END IF;

 GRANT astir_infra_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
 SET LOCAL ROLE astir_infra_owner;
 SELECT s.id INTO STRICT sid FROM infrastructure.systems s JOIN infrastructure.categories c ON c.id=s.category_id
 WHERE s.code='U-SYS-004' AND c.code='UTILITIES' AND s.archived_at IS NULL AND c.archived_at IS NULL
 FOR UPDATE OF s NOWAIT;
 SELECT jsonb_agg(jsonb_build_object('code',q.code,'name',q.name,'location',q.place) ORDER BY q.code)
 INTO coverage FROM (
  SELECT a.code,a.name,l.name AS place FROM infrastructure.assets a
  JOIN infrastructure.locations l ON l.id=a.location_id
  JOIN infrastructure.system_locations m ON m.active_system_id=sid AND m.active_location_id=l.id
  WHERE a.system_id=sid AND a.kind='AREA' AND a.archived_at IS NULL AND l.archived_at IS NULL
   AND (a.id,a.code,l.code) IN (
    ('3bd4d803-fd2b-4a49-92f3-8736f34df814'::uuid,'U-Z-001','LOC-001'),
    ('6f51ceab-9a9a-43bb-9bf3-654d2e86118d'::uuid,'U-Z-002','LOC-004'),
    ('68e86927-4487-4ae5-84f2-e1db668ec633'::uuid,'U-Z-006','LOC-006'))
  ORDER BY a.code FOR SHARE OF a,l,m NOWAIT
 ) q;
 IF jsonb_array_length(coverage) IS DISTINCT FROM 3
 OR (SELECT count(*) FROM infrastructure.assets WHERE system_id=sid AND kind='AREA' AND archived_at IS NULL)<>3
 OR EXISTS(SELECT FROM infrastructure.production_asset_links WHERE production_id=49)
 OR EXISTS(SELECT FROM infrastructure.preventive_plans WHERE asset_id IN
   (SELECT id FROM infrastructure.assets WHERE system_id=sid AND kind='AREA'))
 OR (SELECT count(*) FROM infrastructure.preventive_plans WHERE system_id=sid)<>(CASE WHEN original THEN 0 ELSE 1 END)
 THEN RAISE EXCEPTION 'Unexpected gas coverage, link or existing plans'; END IF;
 SELECT jsonb_agg(jsonb_build_object('title',j->>'task','minutes',(j->>'duration_min')::int,
   'section',j->>'section','unit',j->>'unit','impact','safety','production_task_id',(j->>'id')::int,
   'start',to_char((j->>'planned_start_at')::timestamptz AT TIME ZONE 'Europe/Athens','HH24:MI'),
   'end',to_char((j->>'due_date')::timestamptz AT TIME ZONE 'Europe/Athens','HH24:MI'),
   'areas',CASE WHEN i<=4 THEN coverage ELSE coverage-2 END) ORDER BY i)
 INTO checklist FROM jsonb_array_elements(jobs) WITH ORDINALITY AS x(j,i);

 IF original THEN
  IF EXISTS(SELECT FROM infrastructure.audit_events WHERE changes->>'batch'=batch)
  THEN RAISE EXCEPTION 'GAS-110 already used'; END IF;
 ELSE
  SELECT changes INTO STRICT receipt FROM infrastructure.audit_events
   WHERE entity_type='preventive_plans' AND action='CREATE' AND changes->>'batch'=batch;
  SELECT p.id,to_jsonb(p) INTO STRICT plan_id_new,snapshot FROM infrastructure.preventive_plans p
   WHERE p.id=(receipt->'after'->>'id')::uuid AND p.system_id=sid FOR UPDATE NOWAIT;
  IF snapshot IS DISTINCT FROM receipt->'after' OR jobs IS DISTINCT FROM receipt->'marked'
   OR checklist IS DISTINCT FROM snapshot->'steps' OR package_title IS DISTINCT FROM snapshot->>'title'
   OR EXISTS(SELECT FROM infrastructure.preventive_visits WHERE plan_id=plan_id_new)
  THEN RAISE EXCEPTION 'Package already used or changed. Stop'; END IF;
 END IF;
 IF mode_name IN ('APPLY','UNDO') THEN
  IF original THEN
   INSERT INTO infrastructure.preventive_plans AS p(id,system_id,kind,title,months,first_due,due,steps)
    VALUES(gen_random_uuid(),sid,'PP',package_title,1,cycle_day,cycle_day,checklist)
    RETURNING p.id,to_jsonb(p) INTO STRICT plan_id_new,snapshot;
  ELSE
   DELETE FROM infrastructure.preventive_plans WHERE id=plan_id_new;
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing imported plan'; END IF;
  END IF;
  SET LOCAL ROLE astircmms_user;
  UPDATE public.maintenance_tasks SET deleted_at=CASE WHEN original THEN transaction_timestamp() END
   WHERE asset_id=49 AND id BETWEEN 2641 AND 2646 AND (deleted_at IS NULL)=original;
  GET DIAGNOSTICS n=ROW_COUNT;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO post_jobs FROM public.maintenance_tasks t
   WHERE asset_id=49 AND id BETWEEN 2641 AND 2646;
  IF n<>6 OR (NOT original AND post_jobs IS DISTINCT FROM receipt->'source')
   OR (original AND (SELECT jsonb_agg(j||jsonb_build_object('deleted_at',NULL) ORDER BY j->>'id')
       FROM jsonb_array_elements(post_jobs) j WHERE j->>'deleted_at' IS NOT NULL) IS DISTINCT FROM jobs)
  THEN RAISE EXCEPTION 'Unexpected changes in source tasks'; END IF;
  UPDATE public.assets SET active=NOT original WHERE id=49 AND active=original;
  IF NOT FOUND THEN RAISE EXCEPTION 'Asset state changed'; END IF;
  SET LOCAL ROLE astir_infra_owner;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
  VALUES(session_user::text,'preventive_plans',plan_id_new,CASE WHEN original THEN 'CREATE' ELSE 'ARCHIVE' END,
    jsonb_build_object('batch',batch,'production_id',49,'package',22,'assignment',19,'visit',25,
    'reference_visit',24,'source',jobs,'marked',post_jobs,'before',CASE WHEN NOT original THEN snapshot END,
    'after',CASE WHEN original THEN snapshot END));
 END IF;
 SET LOCAL ROLE astircmms_user;
 REVOKE astir_infra_owner FROM CURRENT_USER GRANTED BY CURRENT_USER RESTRICT;
 IF pg_has_role(session_user,'astir_infra_owner','SET,USAGE') THEN RAISE EXCEPTION 'Unexpected membership'; END IF;
 RAISE NOTICE 'GAS-110 % OK | PP0022 | 6 SAFETY | 95 min | 16 Jan 2027 | plan number %',mode_name,snapshot->>'number';
END
$gas$;
