module.exports=({bundle,output,previous})=>{
 const sql=`
CREATE TABLE infrastructure.breakdowns (
 id uuid PRIMARY KEY,
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 asset_id uuid NOT NULL REFERENCES infrastructure.assets(id) ON DELETE RESTRICT,
 target_label text NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 120),
 description text NOT NULL CHECK(length(description)<=1000),
 state text NOT NULL CHECK(state IN ('OPEN','IN_PROGRESS','RESTORED','CLOSED')),
 started_at timestamptz NOT NULL,
 episode_start timestamptz NOT NULL,
 episodes jsonb NOT NULL DEFAULT '[]',
 tasks jsonb NOT NULL DEFAULT '[]',
 closed_at timestamptz,
 verification jsonb,
 version integer NOT NULL DEFAULT 1,
 CHECK((state='CLOSED')=(closed_at IS NOT NULL))
);
CREATE INDEX breakdowns_target ON infrastructure.breakdowns(asset_id,number DESC);
CREATE VIEW infrastructure.utility_breakdowns WITH (security_barrier=true) AS
 SELECT s.code AS system_code,a.code,a.xmin::text AS revision,b.*
 FROM infrastructure.assets a JOIN infrastructure.systems s ON a.system_id=s.id
 JOIN infrastructure.categories c ON c.id=s.category_id
 LEFT JOIN infrastructure.breakdowns b ON b.asset_id=a.id
 WHERE a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL AND c.code='UTILITIES';

CREATE FUNCTION infrastructure.guard_breakdown() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF EXISTS (SELECT FROM infrastructure.breakdowns b WHERE b.asset_id=OLD.id AND b.state<>'CLOSED')
 THEN RAISE EXCEPTION 'Active breakdown' USING ERRCODE='P6401'; END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER breakdown_guard BEFORE UPDATE OF archived_at,location_id ON infrastructure.assets
 FOR EACH ROW WHEN (OLD.archived_at IS NULL AND
  (NEW.archived_at IS NOT NULL OR OLD.location_id IS DISTINCT FROM NEW.location_id))
 EXECUTE FUNCTION infrastructure.guard_breakdown();

CREATE FUNCTION infrastructure.save_breakdown(target text,item_code text,p jsonb,actor text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $save$
DECLARE
 aid uuid;
 label text;
 bid uuid := (p->>'id')::uuid;
 op text := p->>'op';
 prior infrastructure.breakdowns%ROWTYPE;
 b infrastructure.breakdowns%ROWTYPE;
 moment timestamptz := (p->>'at')::timestamptz;
 idx integer := (p->>'index')::integer;
 entry jsonb;
 details jsonb := jsonb_build_object('actor',actor,'at',clock_timestamp(),'note',p->>'note');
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
 IF (op IN ('CREATE','RESTORE') AND (moment IS NULL OR moment>clock_timestamp() OR moment<'1900-01-01'))
 OR (op IN ('DONE','RESTORE','VERIFY','REOPEN') AND coalesce(length(trim(p->>'note')),0) NOT BETWEEN 1 AND 1000)
 THEN RAISE EXCEPTION 'Invalid time or note' USING ERRCODE='22023'; END IF;
 IF op='CREATE' THEN
  INSERT INTO infrastructure.breakdowns(id,asset_id,target_label,title,description,state,started_at,episode_start)
  VALUES(bid,aid,label,p->>'title',p->>'description','OPEN',moment,moment) RETURNING * INTO b;
 ELSE
  SELECT * INTO prior FROM infrastructure.breakdowns WHERE id=bid AND asset_id=aid AND version=(p->>'version')::integer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale breakdown' USING ERRCODE='P5201'; END IF;
  b:=prior;
  IF op='START' AND b.state='OPEN' THEN
   b.state:='IN_PROGRESS';
  ELSIF op='ASSIGN' AND b.state IN ('OPEN','IN_PROGRESS') THEN
   IF coalesce(length(trim(p->>'title')),0) NOT BETWEEN 1 AND 120 OR coalesce(length(trim(p->>'name')),0)=0
     OR coalesce((p->>'person')::integer,0)<=0 THEN RAISE EXCEPTION 'Invalid task' USING ERRCODE='22023'; END IF;
   b.tasks:=b.tasks||jsonb_build_object('title',p->>'title','name',p->>'name','person',p->'person','assigned_by',actor,'assigned_at',clock_timestamp());
  ELSIF op='DONE' AND b.state='IN_PROGRESS' AND idx>=0 AND idx<jsonb_array_length(b.tasks)
    AND NOT (b.tasks->idx ? 'done') AND (p->>'minutes')::integer BETWEEN 1 AND 9999 THEN
   b.tasks:=jsonb_set(b.tasks,ARRAY[idx::text,'done'],details||jsonb_build_object('minutes',(p->>'minutes')::integer));
  ELSIF op='RESTORE' AND b.state='IN_PROGRESS' AND moment>=b.episode_start
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(b.tasks) WHERE NOT (value ? 'done'))
    AND jsonb_typeof(p->'impact')='array' AND p->'reviewed'='true'::jsonb THEN
   FOR entry IN SELECT value FROM jsonb_array_elements(p->'impact') LOOP
    IF (entry->>'kind' IN ('DOWN','SUPPLY','LINE') AND (entry->>'kind'<>'LINE' OR length(trim(entry->>'line')) BETWEEN 1 AND 60)
       AND (entry->>'start')::timestamptz>=b.episode_start AND (entry->>'end')::timestamptz<=moment
       AND (entry->>'start')::timestamptz<(entry->>'end')::timestamptz) IS NOT TRUE
    THEN RAISE EXCEPTION 'Invalid impact' USING ERRCODE='22023'; END IF;
   END LOOP;
   b.episodes:=b.episodes||jsonb_build_object('start',b.episode_start,'end',moment,'impact',p->'impact','restore',details);
   b.state:='RESTORED';
  ELSIF op='CLOSE' AND b.state='RESTORED' THEN
   b.state:='CLOSED'; b.closed_at:=clock_timestamp();
  ELSIF op='VERIFY' AND b.state IN ('RESTORED','CLOSED') AND b.verification IS NULL THEN
   b.verification:=details;
  ELSIF op='REOPEN' AND b.state IN ('RESTORED','CLOSED') THEN
   b.episodes:=jsonb_set(b.episodes,ARRAY['-1','reopen'],details);
   b.episode_start:=date_trunc('milliseconds',clock_timestamp());
   b.state:='OPEN'; b.closed_at:=NULL; b.verification:=NULL;
  ELSE RAISE EXCEPTION 'Invalid transition' USING ERRCODE='P6402';
  END IF;
  UPDATE infrastructure.breakdowns SET state=b.state,tasks=b.tasks,episodes=b.episodes,
    episode_start=b.episode_start,closed_at=b.closed_at,verification=b.verification,version=b.version+1
    WHERE id=bid RETURNING * INTO b;
 END IF;
 INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
 VALUES(actor,'breakdowns',bid,CASE WHEN op='CREATE' THEN 'CREATE' ELSE 'UPDATE' END,
   jsonb_build_object('op',op,'before',CASE WHEN op<>'CREATE' THEN to_jsonb(prior) END,'after',to_jsonb(b)));
 RETURN b.number;
END $save$;
REVOKE ALL ON infrastructure.breakdowns,infrastructure.utility_breakdowns FROM PUBLIC;
REVOKE ALL ON FUNCTION infrastructure.guard_breakdown(),infrastructure.save_breakdown(text,text,jsonb,text) FROM PUBLIC;
GRANT SELECT ON infrastructure.breakdowns TO astir_infra_inspector;
GRANT SELECT ON infrastructure.utility_breakdowns TO astir_utilities_reader,astir_infra_inspector;
GRANT EXECUTE ON FUNCTION infrastructure.save_breakdown(text,text,jsonb,text) TO astir_utilities_writer;`;
 const after=previous.replace("ten registry tables","eleven registry tables")
  .replace("'audit_events','categories'","'audit_events','breakdowns','categories'")
  .replace("six sequences","seven sequences").replace("'area_no','location_no'","'area_no','breakdowns_number_seq','location_no'")
  .replace("twelve functions","fourteen functions")
  .replace("'guard_planned_archive'","'guard_breakdown','guard_planned_archive'")
  .replace("'save_planned'","'save_breakdown','save_planned'")
  .replace("seventeen enabled triggers","eighteen enabled triggers").replace("t.tgenabled='O')=17","t.tgenabled='O')=18")
  .replaceAll("'utility_planned','utility_preventive','utility_visits'","'utility_planned','utility_preventive','utility_visits','utility_breakdowns'")
  .replaceAll("('preventive_plans','preventive_visits','planned_tasks'","('breakdowns','preventive_plans','preventive_visits','planned_tasks'")
  .replace("'))=20","'))=22")
  .replace("'save_planned','save_preventive')","'save_planned','save_preventive','save_breakdown')")
  + `
UNION ALL SELECT '23 breakdown view', EXISTS (SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
 AND relname='utility_breakdowns' AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '24 breakdown writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
UNION ALL SELECT '25 breakdown guard', EXISTS (
 SELECT FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc f ON f.oid=t.tgfoid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname='assets'
 AND t.tgname='breakdown_guard' AND t.tgenabled='O' AND f.proname='guard_breakdown')`;
 require('./breakdown-recovery.cjs')({bundle,output,previous:after,base:sql});
 output('067_breakdowns.up.sql',bundle(false,{title:'Install Utilities breakdowns',rotated:true,pre:previous,sql,after}));
 output('068_breakdowns.verify.sql',`-- Read only. Expect 30 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('067_breakdowns.down.sql',bundle(false,{title:'Remove empty breakdown module only',rotated:true,pre:after,after:previous,sql:`
LOCK TABLE infrastructure.breakdowns IN ACCESS EXCLUSIVE MODE;
DO $empty$ BEGIN
 IF EXISTS(SELECT FROM infrastructure.breakdowns)
 THEN RAISE EXCEPTION 'Breakdowns exist. Disable feature only.'; END IF;
END $empty$;
DROP TRIGGER breakdown_guard ON infrastructure.assets;
DROP FUNCTION infrastructure.guard_breakdown(),infrastructure.save_breakdown(text,text,jsonb,text) RESTRICT;
DROP VIEW infrastructure.utility_breakdowns RESTRICT;
DROP TABLE infrastructure.breakdowns RESTRICT;`}));
};
