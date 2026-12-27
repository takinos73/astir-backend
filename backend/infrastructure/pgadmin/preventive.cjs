// Extend the 6.2 ownership and ACL assertions for the new objects only.
module.exports=({bundle,output,previous})=>{
 const sql=`
CREATE TABLE infrastructure.preventive_plans (
 id uuid PRIMARY KEY,
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 asset_id uuid NOT NULL REFERENCES infrastructure.assets(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN ('PP','PM')),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 120),
 months integer NOT NULL CHECK(months BETWEEN 1 AND 120),
 first_due date NOT NULL CHECK(first_due BETWEEN date '1900-01-01' AND date '9900-12-31'),
 due date NOT NULL,
 cycle integer NOT NULL DEFAULT 1 CHECK(cycle>0),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 steps jsonb NOT NULL CHECK(jsonb_typeof(steps)='array' AND jsonb_array_length(steps)>=1
   AND (kind='PP' OR jsonb_array_length(steps)=1))
);
CREATE UNIQUE INDEX preventive_title ON infrastructure.preventive_plans(asset_id,kind,infrastructure.name_key(title));
CREATE INDEX preventive_due ON infrastructure.preventive_plans(asset_id,kind,due,number);
CREATE TABLE infrastructure.preventive_visits (
 plan_id uuid REFERENCES infrastructure.preventive_plans(id) ON DELETE RESTRICT,
 cycle integer NOT NULL,
 due date NOT NULL,
 next_due date NOT NULL CHECK(next_due>due),
 steps jsonb NOT NULL,
 target_label text NOT NULL,
 closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(plan_id,cycle)
);
CREATE INDEX preventive_closed ON infrastructure.preventive_visits(closed_at DESC,plan_id,cycle);

-- A visit is written once. The plan holds only the current checklist.
CREATE VIEW infrastructure.utility_preventive WITH (security_barrier=true) AS
 SELECT s.code AS system_code,a.code,a.xmin::text AS revision,p.id,p.number,p.kind,p.title,
   p.months,p.version,p.cycle,p.steps,p.due,
   (p.first_due+make_interval(months=>p.months*p.cycle))::date AS next_due
 FROM infrastructure.assets a JOIN infrastructure.systems s ON a.system_id=s.id
 JOIN infrastructure.categories c ON c.id=s.category_id
 LEFT JOIN infrastructure.preventive_plans p ON p.asset_id=a.id
 WHERE a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL AND c.code='UTILITIES';
CREATE VIEW infrastructure.utility_visits WITH (security_barrier=true) AS
 SELECT p.system_code,p.code,p.id,p.number,p.kind,p.title,p.months,
   v.cycle,v.due,v.next_due,v.steps,v.closed_at,v.target_label
 FROM infrastructure.utility_preventive p JOIN infrastructure.preventive_visits v ON v.plan_id=p.id;

CREATE FUNCTION infrastructure.guard_preventive() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF EXISTS (SELECT FROM infrastructure.preventive_plans p WHERE p.asset_id=OLD.id
   AND jsonb_path_exists(p.steps,'$[*].log'))
 THEN RAISE EXCEPTION 'Visit in progress' USING ERRCODE='P6301'; END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER preventive_guard BEFORE UPDATE OF archived_at,location_id ON infrastructure.assets
 FOR EACH ROW WHEN (OLD.archived_at IS NULL AND
  (NEW.archived_at IS NOT NULL OR OLD.location_id IS DISTINCT FROM NEW.location_id))
 EXECUTE FUNCTION infrastructure.guard_preventive();

CREATE FUNCTION infrastructure.save_preventive(target text,item_code text,p jsonb,actor text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $save$
DECLARE
 aid uuid;
 label text;
 pid uuid := (p->>'id')::uuid;
 op text := p->>'op';
 prior infrastructure.preventive_plans%ROWTYPE;
 saved infrastructure.preventive_plans%ROWTYPE;
 visit infrastructure.preventive_visits%ROWTYPE;
 idx integer;
 checklist jsonb;
 step jsonb;
 following date;
BEGIN
 IF session_user<>'astir_utilities_writer' OR actor IS NULL OR actor !~ '^technician:[0-9]{1,20}$'
 THEN RAISE EXCEPTION 'Invalid writer' USING ERRCODE='42501'; END IF;
 SELECT a.id,concat_ws(' › ',s.name,l.name,a.code,a.name,a.serial_number) INTO aid,label
 FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
 JOIN infrastructure.locations l ON l.id=a.location_id
 JOIN infrastructure.categories c ON c.id=s.category_id
 WHERE a.code=item_code AND s.code=target AND c.code='UTILITIES' AND a.xmin::text=p->>'revision'
 AND a.archived_at IS NULL AND s.archived_at IS NULL AND l.archived_at IS NULL AND c.archived_at IS NULL
 FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale asset' USING ERRCODE='P5201'; END IF;
 IF op='CREATE' THEN
  checklist:=p->'steps';
  IF jsonb_typeof(checklist) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid steps' USING ERRCODE='22023'; END IF;
  FOR step IN SELECT value FROM jsonb_array_elements(checklist) LOOP
   IF jsonb_typeof(step->'title') IS DISTINCT FROM 'string' OR length(btrim(step->>'title')) NOT BETWEEN 1 AND 120
     OR jsonb_typeof(step->'minutes') IS DISTINCT FROM 'number' OR (step->>'minutes')::integer NOT BETWEEN 1 AND 9999
     OR step - 'title' - 'minutes'<>'{}'::jsonb
   THEN RAISE EXCEPTION 'Invalid step' USING ERRCODE='22023'; END IF;
  END LOOP;
  INSERT INTO infrastructure.preventive_plans(id,asset_id,kind,title,months,first_due,due,steps)
   VALUES(pid,aid,p->>'kind',btrim(p->>'title'),(p->>'months')::int,(p->>'due')::date,(p->>'due')::date,checklist)
   RETURNING * INTO saved;
 ELSE
  SELECT * INTO prior FROM infrastructure.preventive_plans WHERE id=pid AND asset_id=aid FOR UPDATE;
  IF NOT FOUND OR prior.version::text IS DISTINCT FROM p->>'version'
  THEN RAISE EXCEPTION 'Stale plan' USING ERRCODE='P5201'; END IF;
  checklist:=prior.steps;
  IF op IN ('DONE','UNDO') THEN
   idx:=(p->>'index')::integer;
   IF idx IS NULL OR idx<0 OR idx>=jsonb_array_length(checklist)
     OR ((checklist->idx) ? 'log') IS DISTINCT FROM (op='UNDO')
   THEN RAISE EXCEPTION 'Invalid step state' USING ERRCODE='P5201'; END IF;
   IF op='DONE' THEN
    IF coalesce((p->>'person')::int,0)<=0 OR nullif(btrim(p->>'name'),'') IS NULL
       OR coalesce((p->>'actual')::int,0) NOT BETWEEN 1 AND 9999 OR length(p->>'note')>500
    THEN RAISE EXCEPTION 'Invalid execution' USING ERRCODE='22023'; END IF;
    checklist:=jsonb_set(checklist,ARRAY[idx::text,'log'],jsonb_build_object(
      'person',(p->>'person')::int,'name',p->>'name','minutes',(p->>'actual')::int,
      'note',p->>'note','at',clock_timestamp()));
   ELSE
    checklist:=checklist #- ARRAY[idx::text,'log'];
   END IF;
  ELSIF op IS DISTINCT FROM 'CLOSE' OR prior.kind<>'PP' THEN
   RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023';
  END IF;
  IF op='CLOSE' OR (prior.kind='PM' AND op='DONE') THEN
   IF EXISTS(SELECT FROM jsonb_array_elements(checklist) x WHERE NOT (x ? 'log'))
   THEN RAISE EXCEPTION 'Incomplete visit' USING ERRCODE='P6302'; END IF;
   -- Always anchor to the initial due date, even after a short month or a late visit.
   following:=(prior.first_due+make_interval(months=>prior.months*prior.cycle))::date;
   INSERT INTO infrastructure.preventive_visits(plan_id,cycle,due,next_due,steps,target_label)
     VALUES(pid,prior.cycle,prior.due,following,checklist,label) RETURNING * INTO visit;
   SELECT jsonb_agg(value-'log' ORDER BY ordinality) INTO checklist FROM jsonb_array_elements(checklist) WITH ORDINALITY;
  END IF;
  UPDATE infrastructure.preventive_plans SET steps=checklist,version=version+1,
   cycle=cycle+CASE WHEN following IS NULL THEN 0 ELSE 1 END,due=coalesce(following,due)
   WHERE id=pid RETURNING * INTO saved;
 END IF;
 INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
 VALUES(actor,'preventive_plans',pid,CASE WHEN op='CREATE' THEN 'CREATE' ELSE 'UPDATE' END,
   jsonb_build_object('op',op,'index',p->'index','before',CASE WHEN op<>'CREATE' THEN to_jsonb(prior) END,
     'after',to_jsonb(saved),'visit',CASE WHEN following IS NOT NULL THEN to_jsonb(visit) END));
 RETURN saved.number;
END $save$;
REVOKE ALL ON infrastructure.preventive_plans,infrastructure.preventive_visits,
 infrastructure.utility_preventive,infrastructure.utility_visits FROM PUBLIC;
REVOKE ALL ON FUNCTION infrastructure.guard_preventive(),infrastructure.save_preventive(text,text,jsonb,text) FROM PUBLIC;
GRANT SELECT ON infrastructure.preventive_plans,infrastructure.preventive_visits TO astir_infra_inspector;
GRANT SELECT ON infrastructure.utility_preventive,infrastructure.utility_visits TO astir_utilities_reader,astir_infra_inspector;
GRANT EXECUTE ON FUNCTION infrastructure.save_preventive(text,text,jsonb,text) TO astir_utilities_writer;`;
 const after=previous.replace("eight registry tables","ten registry tables")
  .replace("'planned_tasks','system_locations'","'planned_tasks','preventive_plans','preventive_visits','system_locations'")
  .replace("five sequences","six sequences")
  .replace("'planned_tasks_wo_seq','system_no'","'planned_tasks_wo_seq','preventive_plans_number_seq','system_no'")
  .replace("ten functions","twelve functions")
  .replace("'guard_planned_archive','log_change'","'guard_planned_archive','guard_preventive','log_change'")
  .replace("'save_planned','save_utility_profile'","'save_planned','save_preventive','save_utility_profile'")
  .replace("sixteen enabled triggers","seventeen enabled triggers").replace("t.tgenabled='O')=16","t.tgenabled='O')=17")
  .replaceAll("'utility_profiles','utility_planned'","'utility_profiles','utility_planned','utility_preventive','utility_visits'")
  .replaceAll("('planned_tasks','asset_profiles'","('preventive_plans','preventive_visits','planned_tasks','asset_profiles'")
  .replace("'))=16","'))=20")
  .replace("'save_utility_profile','save_planned')","'save_utility_profile','save_planned','save_preventive')")
  + `
UNION ALL SELECT '20 preventive views', (SELECT count(*)=2 FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
 AND relname IN ('utility_preventive','utility_visits') AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '21 preventive writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
UNION ALL SELECT '22 preventive visit guard', EXISTS (
 SELECT FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc f ON f.oid=t.tgfoid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname='assets'
 AND t.tgname='preventive_guard' AND t.tgenabled='O' AND f.proname='guard_preventive')`;
 require('./breakdowns.cjs')({bundle,output,previous:after});
 output('065_preventive.up.sql',bundle(false,{title:'Install Utilities preventive plans and visits',rotated:true,pre:previous,sql,after}));
 output('066_preventive.verify.sql',`-- Read only. PROD NEW after 065. Expect 27 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('065_preventive.down.sql',bundle(false,{title:'Remove empty preventive module only',rotated:true,pre:after,after:previous,sql:`
LOCK TABLE infrastructure.preventive_plans,infrastructure.preventive_visits IN ACCESS EXCLUSIVE MODE;
DO $empty$ BEGIN
 IF EXISTS(SELECT FROM infrastructure.preventive_plans) OR EXISTS(SELECT FROM infrastructure.preventive_visits)
 THEN RAISE EXCEPTION 'Preventive records exist. Disable feature only.'; END IF;
END $empty$;
DROP TRIGGER preventive_guard ON infrastructure.assets;
DROP FUNCTION infrastructure.guard_preventive(),infrastructure.save_preventive(text,text,jsonb,text) RESTRICT;
DROP VIEW infrastructure.utility_visits RESTRICT;
DROP VIEW infrastructure.utility_preventive RESTRICT;
DROP TABLE infrastructure.preventive_visits RESTRICT;
DROP TABLE infrastructure.preventive_plans RESTRICT;`}));
};
