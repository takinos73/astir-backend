// Phase 5.3. Generated as a single transaction by build.cjs.
module.exports = ({bundle,output,previous}) => {
  const sql = `CREATE TABLE infrastructure.system_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  system_id uuid NOT NULL REFERENCES infrastructure.systems(id) ON DELETE RESTRICT,
  location_id uuid NOT NULL REFERENCES infrastructure.locations(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  active_system_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN system_id END) STORED
    REFERENCES infrastructure.systems(active_id) ON DELETE RESTRICT,
  active_location_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN location_id END) STORED
    REFERENCES infrastructure.locations(active_id) ON DELETE RESTRICT,
  UNIQUE(system_id,location_id), UNIQUE(active_system_id,active_location_id)
);
CREATE TRIGGER record_event AFTER INSERT OR UPDATE ON infrastructure.system_locations
  FOR EACH ROW EXECUTE FUNCTION infrastructure.log_change();
CREATE TRIGGER archive_only BEFORE DELETE OR TRUNCATE ON infrastructure.system_locations
  FOR EACH STATEMENT EXECUTE FUNCTION infrastructure.reject_change();

-- No implicit approval of legacy combinations. An active inventory requires separate review.
ALTER TABLE infrastructure.assets ADD CONSTRAINT assets_approved_pair
  FOREIGN KEY(active_system_id,active_location_id)
  REFERENCES infrastructure.system_locations(active_system_id,active_location_id) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE VIEW infrastructure.utility_locations WITH (security_barrier=true) AS
SELECT code,name,description FROM infrastructure.locations WHERE archived_at IS NULL;

CREATE VIEW infrastructure.utility_mapping WITH (security_barrier=true) AS
SELECT s.code,
  coalesce((SELECT jsonb_object_agg(l.code,jsonb_build_object('equipment',n.eq,'areas',n.zones))
    FROM infrastructure.system_locations m
    JOIN infrastructure.locations l ON l.id=m.location_id
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER(WHERE kind='EQUIPMENT') AS eq,count(*) FILTER(WHERE kind='AREA') AS zones
      FROM infrastructure.assets a WHERE a.system_id=m.system_id AND a.location_id=m.location_id
        AND a.archived_at IS NULL
    ) n WHERE m.active_system_id=s.id),'{}'::jsonb) AS links,
  coalesce((SELECT jsonb_agg(h ORDER BY h.occurred_at DESC) FROM (
    SELECT e.occurred_at,e.actor_ref,e.action,e.entity_type,l.name AS location_name,
      e.changes->'after'->>'name' AS asset_name
    FROM infrastructure.audit_events e
    JOIN infrastructure.locations l ON l.id=(e.changes->'after'->>'location_id')::uuid
    WHERE e.entity_type IN ('system_locations','assets')
      AND e.changes->'after'->>'system_id'=s.id::text
    ORDER BY e.occurred_at DESC LIMIT 50
  ) h),'[]'::jsonb) AS history
FROM infrastructure.systems s JOIN infrastructure.categories c ON c.id=s.category_id
WHERE c.code='UTILITIES' AND c.archived_at IS NULL AND s.archived_at IS NULL;

REVOKE ALL ON infrastructure.system_locations, infrastructure.utility_locations, infrastructure.utility_mapping FROM PUBLIC;
GRANT SELECT ON infrastructure.system_locations TO astir_infra_inspector;
GRANT SELECT ON infrastructure.utility_locations, infrastructure.utility_mapping TO astir_infra_inspector,astir_utilities_reader;

CREATE FUNCTION infrastructure.apply_utility_mapping(target text, op text, payload jsonb, actor text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $map$
DECLARE
  sid uuid;
  lid uuid;
  area uuid;
  result text;
  label text := btrim(regexp_replace(payload->>'name','[[:space:]]+',' ','g'));
  note text := nullif(btrim(payload->>'description'),'');
  desired text[];
  expected text[];
  actual text[];
BEGIN
  IF session_user <> 'astir_utilities_writer' OR actor IS NULL OR actor !~ '^technician:[0-9]{1,20}$'
    THEN RAISE EXCEPTION 'Invalid writer' USING ERRCODE='42501'; END IF;
  PERFORM set_config('infrastructure.actor_ref',actor,true);
  IF op IS DISTINCT FROM 'LINKS' AND (label IS NULL OR length(label) NOT BETWEEN 1 AND 160 OR length(note)>2000)
    THEN RAISE EXCEPTION 'Invalid fields' USING ERRCODE='22023'; END IF;

  IF op='LOCATION' THEN
    IF payload ? 'code' THEN
      UPDATE infrastructure.locations SET name=label,description=note
        WHERE code=payload->>'code' AND archived_at IS NULL AND name=payload->>'oldName'
          AND description IS NOT DISTINCT FROM (payload->>'oldDescription') RETURNING code INTO result;
      IF NOT FOUND THEN RAISE EXCEPTION 'Refresh required' USING ERRCODE='P5201'; END IF;
    ELSE
      INSERT INTO infrastructure.locations(name,description) VALUES(label,note) RETURNING code INTO result;
    END IF;
    RETURN result;
  END IF;

  -- Serialize edits per system. The composite FK also protects against concurrent asset inserts.
  SELECT s.id INTO sid FROM infrastructure.systems s
    JOIN infrastructure.categories c ON c.id=s.category_id
    WHERE s.code=target AND c.code='UTILITIES' AND s.archived_at IS NULL AND c.archived_at IS NULL
    FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable system' USING ERRCODE='P5201'; END IF;

  IF op='LINKS' THEN
    IF jsonb_typeof(payload->'locations') IS DISTINCT FROM 'array'
       OR jsonb_typeof(payload->'previous') IS DISTINCT FROM 'array'
      THEN RAISE EXCEPTION 'Invalid list' USING ERRCODE='22023'; END IF;
    desired := ARRAY(SELECT x FROM jsonb_array_elements_text(payload->'locations') x ORDER BY x);
    expected := ARRAY(SELECT x FROM jsonb_array_elements_text(payload->'previous') x ORDER BY x);
    actual := ARRAY(SELECT l.code FROM infrastructure.system_locations m JOIN infrastructure.locations l
      ON l.id=m.location_id WHERE m.active_system_id=sid ORDER BY l.code);
    IF actual IS DISTINCT FROM expected OR cardinality(desired)<>(SELECT count(*) FROM infrastructure.locations
        WHERE code=ANY(desired) AND archived_at IS NULL)
      THEN RAISE EXCEPTION 'Refresh required' USING ERRCODE='P5201'; END IF;
    UPDATE infrastructure.system_locations m SET archived_at=clock_timestamp()
      FROM infrastructure.locations l WHERE m.active_system_id=sid AND m.location_id=l.id
        AND NOT (l.code=ANY(desired));
    INSERT INTO infrastructure.system_locations AS m(system_id,location_id)
      SELECT sid,l.id FROM infrastructure.locations l WHERE l.code=ANY(desired) AND NOT (l.code=ANY(actual))
      ON CONFLICT(system_id,location_id) DO UPDATE SET archived_at=NULL WHERE m.archived_at IS NOT NULL;
    RETURN target;
  END IF;

  IF op IN ('EQUIPMENT','AREA') THEN
    SELECT l.id INTO lid FROM infrastructure.locations l JOIN infrastructure.system_locations m
      ON m.active_location_id=l.id WHERE m.active_system_id=sid AND l.code=payload->>'location';
    IF NOT FOUND THEN RAISE EXCEPTION 'Unapproved pair' USING ERRCODE='P5301'; END IF;
    IF op='EQUIPMENT' AND payload->>'area' IS NOT NULL THEN
      SELECT id INTO area FROM infrastructure.assets WHERE code=payload->>'area' AND kind='AREA'
        AND location_id=lid AND system_id=sid AND archived_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invalid area' USING ERRCODE='P5301'; END IF;
    END IF;
    INSERT INTO infrastructure.assets(system_id,location_id,kind,name,description,bounds,equipment_type,
        maker,model,serial_number,area_id)
      VALUES(sid,lid,op,label,note,payload->>'bounds',payload->>'equipmentType',
        payload->>'maker',payload->>'model',payload->>'serial',area) RETURNING code INTO result;
    RETURN result;
  END IF;
  RAISE EXCEPTION 'Unknown operation' USING ERRCODE='22023';
END
$map$;
REVOKE ALL ON FUNCTION infrastructure.apply_utility_mapping(text,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION infrastructure.apply_utility_mapping(text,text,jsonb,text) TO astir_utilities_writer;`;

  const after=previous
    .replace("02 five registry tables","02 six registry tables")
    .replace("'locations','systems']","'locations','system_locations','systems']")
    .replace("04 five functions","04 six functions")
    .replace("ARRAY['log_change'","ARRAY['apply_utility_mapping','log_change'")
    .replace("06 thirteen enabled triggers","06 fifteen enabled triggers").replace(")=13)",")=15)")
    .replaceAll("'locations','systems','utility_systems'","'locations','systems','system_locations','utility_systems'")
    .replaceAll("'utility_systems','utility_assets'","'utility_systems','utility_assets','utility_locations','utility_mapping'")
    .replace("'))=7","'))=10")
    .replace("p.proname='save_utility_system' AND g.grantee","p.proname IN ('save_utility_system','apply_utility_mapping') AND g.grantee")
    + `
UNION ALL SELECT '12 approved pairs and audit', EXISTS (
 SELECT FROM pg_constraint k JOIN pg_class m ON m.oid=k.confrelid
 WHERE k.conname='assets_approved_pair' AND k.convalidated AND k.contype='f'
 AND m.relnamespace='infrastructure'::regnamespace AND m.relname='system_locations'
 AND k.conrelid=(SELECT oid FROM pg_class WHERE relnamespace=m.relnamespace AND relname='assets')
 AND (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=m.oid AND NOT t.tgisinternal
   AND t.tgname IN ('record_event','archive_only') AND t.tgenabled='O')=2)
UNION ALL SELECT '13 mapping views and writer', (
 SELECT count(*)=2 FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
   AND relkind='v' AND relname IN ('utility_mapping','utility_locations')
   AND 'security_barrier=true'=ANY(reloptions) AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
 AND EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
    AND proname='apply_utility_mapping' AND proargtypes='25 25 3802 25'::oidvector
    AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
    AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))`;
  output('057_mapping.up.sql',bundle(false,{title:'Install approved pairs only with empty active inventory',rotated:true,pre:previous,sql,after}));
  output('058_mapping.verify.sql',`-- PROD NEW. Expect 18 OK.
SELECT check_name, CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
  output('057_mapping.down.sql',bundle(false,{title:'Remove unused approval schema only',rotated:true,pre:after,
    sql:`LOCK TABLE infrastructure.system_locations IN ACCESS EXCLUSIVE MODE;
DO $empty$
BEGIN
 IF EXISTS (SELECT FROM infrastructure.system_locations) THEN
   RAISE EXCEPTION 'Mapping history exists. Disable feature only.';
 END IF;
END
$empty$;
DROP FUNCTION infrastructure.apply_utility_mapping(text,text,jsonb,text) RESTRICT;
DROP VIEW infrastructure.utility_mapping, infrastructure.utility_locations RESTRICT;
ALTER TABLE infrastructure.assets DROP CONSTRAINT assets_approved_pair;
DROP TABLE infrastructure.system_locations RESTRICT;`,after:previous}));
  require('./inventory.cjs')({bundle,output,previous:after});
};
