-- Phase 8.1 · pgAdmin PROD NEW · Run the entire file. CHECK is read-only.
-- Set mode to APPLY once, then VERIFY. Disable CMMS_TASK_ASSIGNMENTS to roll back the UI.
DO $assignment$
DECLARE
 mode constant text := 'CHECK';
BEGIN
 PERFORM set_config('search_path','pg_catalog',true);
 PERFORM set_config('lock_timeout','2s',true);
 IF current_database()<>'astircmms' OR session_user<>'astir_cmms_prod'
    OR current_user<>'astircmms_user' OR mode NOT IN ('CHECK','APPLY','VERIFY')
 THEN RAISE EXCEPTION 'Check PROD NEW identity and mode'; END IF;
 PERFORM t.id,t.asset_id,t.task,t.section,t.unit,t.duration_min,t.status,t.deleted_at,t.xmin,
   a.active,l.task_order,l.visit_id,v.assignment_id,v.closed_at
 FROM public.maintenance_tasks t JOIN public.assets a ON a.id=t.asset_id
 LEFT JOIN public.preventive_package_visit_tasks l ON l.task_id=t.id
 LEFT JOIN public.preventive_package_visits v ON v.id=l.visit_id LIMIT 0;
 PERFORM id,name,active,role,is_user FROM public.technicians LIMIT 0;
 IF mode<>'VERIFY' AND (to_regnamespace('cmms_work') IS NOT NULL OR NOT has_database_privilege(current_database(),'CREATE'))
 THEN RAISE EXCEPTION 'Check CREATE privilege or existing cmms_work schema'; END IF;
 IF mode='APPLY' THEN
   CREATE SCHEMA cmms_work;
   REVOKE ALL ON SCHEMA cmms_work FROM PUBLIC;
   CREATE TABLE cmms_work.assignment_events(
     seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     work_key text NOT NULL,
     signature jsonb NOT NULL,
     task_id bigint NOT NULL CHECK(task_id>0),
     visit_id bigint,
     previous_id integer,
     assignee integer CHECK(assignee>0),
     assigned_name text,
     actor_id integer NOT NULL CHECK(actor_id>0),
     changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     CHECK ((assignee IS NULL)=(assigned_name IS NULL))
   );
   CREATE INDEX assignment_latest ON cmms_work.assignment_events(work_key,seq DESC);
   REVOKE ALL ON cmms_work.assignment_events FROM PUBLIC;
   REVOKE ALL ON ALL SEQUENCES IN SCHEMA cmms_work FROM PUBLIC;
 END IF;
 IF mode<>'CHECK' THEN
   PERFORM seq,work_key,signature,task_id,visit_id,previous_id,assignee,assigned_name,actor_id,changed_at
   FROM cmms_work.assignment_events LIMIT 0;
   IF NOT EXISTS(SELECT FROM pg_namespace n WHERE n.nspname='cmms_work' AND n.nspowner=current_user::regrole)
     OR EXISTS(SELECT FROM pg_namespace n,LATERAL aclexplode(n.nspacl) g
       WHERE n.nspname='cmms_work' AND g.grantee<>n.nspowner)
     OR EXISTS(SELECT FROM pg_class c LEFT JOIN LATERAL aclexplode(c.relacl) g ON true
       WHERE c.relnamespace='cmms_work'::regnamespace AND (c.relowner<>current_user::regrole OR g.grantee<>c.relowner))
     OR to_regclass('cmms_work.assignment_latest') IS NULL
   THEN RAISE EXCEPTION 'Check assignment ownership, grants or index'; END IF;
 END IF;
 RAISE NOTICE '8.1 Production Assignments % OK',mode;
END $assignment$;
