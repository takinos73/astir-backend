// Phase 6.2. Reuse 6.1's atomic identity, ownership and grant checks.
module.exports=({bundle,output,previous})=>{
 const sql=`
CREATE TABLE infrastructure.planned_tasks (
 id uuid PRIMARY KEY,
 wo bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 asset_id uuid NOT NULL REFERENCES infrastructure.assets(id) ON DELETE RESTRICT,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
 due date NOT NULL CHECK (due BETWEEN date '1900-01-01' AND date '9999-12-31'),
 minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 99999),
 notes text NOT NULL CHECK (length(notes)<=1500),
 assignee integer CHECK (assignee>0),
 assigned_name text,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 finished_at timestamptz,
 performed_by integer CHECK (performed_by>0),
 performed_name text,
 actual integer CHECK (actual BETWEEN 1 AND 99999),
 comment text CHECK (length(comment)<=1500),
 CHECK ((assignee IS NULL)=(assigned_name IS NULL)),
 CHECK (num_nonnulls(finished_at,performed_by,performed_name,actual,comment) IN (0,5))
);
CREATE INDEX planned_open ON infrastructure.planned_tasks(asset_id,due,wo) WHERE finished_at IS NULL;
CREATE INDEX planned_history ON infrastructure.planned_tasks(asset_id,finished_at DESC,wo) WHERE finished_at IS NOT NULL;

CREATE VIEW infrastructure.utility_planned WITH (security_barrier=true) AS
 SELECT s.code AS system_code,a.code,a.xmin::text AS revision,t.id,t.wo,t.title,
  to_char(t.due,'YYYY-MM-DD') AS due,t.minutes,t.notes,t.assignee,t.assigned_name,t.version,
  t.finished_at,t.performed_by,t.performed_name,t.actual,t.comment
 FROM infrastructure.assets a JOIN infrastructure.systems s ON a.system_id=s.id
 JOIN infrastructure.categories c ON c.id=s.category_id
 LEFT JOIN infrastructure.planned_tasks t ON t.asset_id=a.id
 WHERE c.code='UTILITIES' AND c.archived_at IS NULL AND s.archived_at IS NULL AND a.archived_at IS NULL;

-- All writes lock the target first, including the registry archive path.
CREATE FUNCTION infrastructure.guard_planned_archive() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF EXISTS(SELECT FROM infrastructure.planned_tasks WHERE asset_id=OLD.id AND finished_at IS NULL)
 THEN RAISE EXCEPTION 'Open planned tasks' USING ERRCODE='P6201'; END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER planned_archive BEFORE UPDATE OF archived_at ON infrastructure.assets
 FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
 EXECUTE FUNCTION infrastructure.guard_planned_archive();

CREATE FUNCTION infrastructure.save_planned(target text,item_code text,p jsonb,actor text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $planned$
DECLARE
 aid uuid;
 job_id uuid := (p->>'id')::uuid;
 op text := p->>'op';
 prior infrastructure.planned_tasks%ROWTYPE;
 saved infrastructure.planned_tasks%ROWTYPE;
BEGIN
 IF session_user <> 'astir_utilities_writer' OR actor IS NULL OR actor !~ '^technician:[0-9]{1,20}$'
 THEN RAISE EXCEPTION 'Invalid writer' USING ERRCODE='42501'; END IF;
 SELECT a.id INTO aid FROM infrastructure.assets a JOIN infrastructure.systems s ON a.system_id=s.id
 JOIN infrastructure.categories c ON c.id=s.category_id
 WHERE a.code=item_code AND s.code=target AND c.code='UTILITIES' AND a.archived_at IS NULL
 AND s.archived_at IS NULL AND c.archived_at IS NULL AND a.xmin::text=p->>'revision' FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale asset' USING ERRCODE='P5201'; END IF;
 IF op='CREATE' THEN
  INSERT INTO infrastructure.planned_tasks(id,asset_id,title,due,minutes,notes,assignee,assigned_name)
   VALUES(job_id,aid,btrim(p->>'title'),(p->>'due')::date,(p->>'minutes')::integer,p->>'notes',
    (p->>'person')::integer,p->>'name') RETURNING * INTO saved;
 ELSE
  SELECT * INTO prior FROM infrastructure.planned_tasks WHERE id=job_id AND asset_id=aid FOR UPDATE;
  IF NOT FOUND OR prior.version::text IS DISTINCT FROM p->>'version'
    OR (prior.finished_at IS NOT NULL) IS DISTINCT FROM (op='UNDO')
  THEN RAISE EXCEPTION 'Stale order' USING ERRCODE='P5201'; END IF;
  IF op='EDIT' THEN
   UPDATE infrastructure.planned_tasks SET version=version+1,title=btrim(p->>'title'),due=(p->>'due')::date,
    minutes=(p->>'minutes')::integer,notes=p->>'notes',assignee=(p->>'person')::integer,assigned_name=p->>'name'
    WHERE id=job_id RETURNING * INTO saved;
  ELSIF op='DONE' THEN
   UPDATE infrastructure.planned_tasks SET version=version+1,finished_at=clock_timestamp(),
    performed_by=(p->>'person')::integer,performed_name=p->>'name',actual=(p->>'actual')::integer,comment=p->>'comment'
    WHERE id=job_id RETURNING * INTO saved;
  ELSIF op='UNDO' THEN
   UPDATE infrastructure.planned_tasks SET version=version+1,finished_at=NULL,performed_by=NULL,
    performed_name=NULL,actual=NULL,comment=NULL WHERE id=job_id RETURNING * INTO saved;
  ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
 END IF;
 INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
 VALUES(actor,'planned_tasks',job_id,CASE WHEN op='CREATE' THEN 'CREATE' ELSE 'UPDATE' END,
   jsonb_build_object('op',op,'before',CASE WHEN op<>'CREATE' THEN to_jsonb(prior) END,'after',to_jsonb(saved)));
 RETURN saved.wo;
END $planned$;
REVOKE ALL ON infrastructure.planned_tasks,infrastructure.utility_planned FROM PUBLIC;
REVOKE ALL ON FUNCTION infrastructure.guard_planned_archive(),infrastructure.save_planned(text,text,jsonb,text) FROM PUBLIC;
GRANT SELECT ON infrastructure.planned_tasks TO astir_infra_inspector;
GRANT SELECT ON infrastructure.utility_planned TO astir_utilities_reader,astir_infra_inspector;
GRANT EXECUTE ON FUNCTION infrastructure.save_planned(text,text,jsonb,text) TO astir_utilities_writer;`;
 const after=previous.replace("seven registry tables","eight registry tables")
  .replace("'locations','system_locations','systems']","'locations','planned_tasks','system_locations','systems']")
  .replace('four sequences','five sequences').replace("'machine_no','system_no']","'machine_no','planned_tasks_wo_seq','system_no']")
  .replace('eight functions','ten functions').replace("'log_change','manage_utility_record'","'guard_planned_archive','log_change','manage_utility_record'")
  .replace("'reject_change','save_utility_profile'","'reject_change','save_planned','save_utility_profile'")
  .replace('fifteen enabled triggers','sixteen enabled triggers').replace("t.tgenabled='O')=15","t.tgenabled='O')=16")
  .replaceAll("'utility_inventory','utility_profiles'","'utility_inventory','utility_profiles','utility_planned'")
  .replaceAll("('asset_profiles','assets'","('planned_tasks','asset_profiles','assets'")
  .replace("'))=14","'))=16")
  .replace("'manage_utility_record','save_utility_profile')","'manage_utility_record','save_utility_profile','save_planned')")
  + `
UNION ALL SELECT '18 planned reader', EXISTS (
 SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_planned'
 AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '19 planned writer and archive protection', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_planned'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
 AND EXISTS (SELECT FROM pg_trigger WHERE tgrelid=(SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='assets')
 AND tgname='planned_archive' AND tgenabled='O')`;
 require('./preventive.cjs')({bundle,output,previous:after});
 output('063_planned.up.sql',bundle(false,{title:'Install Utilities planned tasks',rotated:true,pre:previous,sql,after}));
 output('064_planned.verify.sql',`-- Read only. PROD NEW after 063. Expect 24 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('063_planned.down.sql',bundle(false,{title:'Remove empty planned module only',rotated:true,pre:after,after:previous,sql:`
LOCK TABLE infrastructure.planned_tasks IN ACCESS EXCLUSIVE MODE;
DO $empty$ BEGIN
 IF EXISTS(SELECT FROM infrastructure.planned_tasks) THEN RAISE EXCEPTION 'Orders exist. Disable feature only.'; END IF;
END $empty$;
DROP TRIGGER planned_archive ON infrastructure.assets;
DROP FUNCTION infrastructure.guard_planned_archive(),infrastructure.save_planned(text,text,jsonb,text) RESTRICT;
DROP VIEW infrastructure.utility_planned RESTRICT;
DROP TABLE infrastructure.planned_tasks RESTRICT;`}));
};
