// Additive 5.4 interface. Older clients keep using the 5.3 views and routines.
module.exports=({bundle,output,previous})=>{
  const sql=`CREATE VIEW infrastructure.utility_icons WITH (security_barrier=true) AS
SELECT s.code,s.name,s.description,s.icon,s.xmin::text AS revision
FROM infrastructure.systems s JOIN infrastructure.categories c ON c.id=s.category_id
WHERE c.code='UTILITIES' AND s.archived_at IS NULL AND c.archived_at IS NULL;

CREATE VIEW infrastructure.utility_inventory WITH (security_barrier=true) AS
SELECT s.code AS system_code,a.code,a.kind,a.name,a.description,a.equipment_type,
 a.maker,a.model,a.serial_number,a.bounds,l.code AS location_code,l.name AS location_name,
 parent.code AS area_code,parent.name AS area_name,a.archived_at,a.xmin::text AS revision,
 (parent.archived_at IS NOT NULL) AS parent_archived,
 EXISTS (SELECT FROM infrastructure.assets x WHERE x.area_id=a.id AND x.archived_at IS NULL) AS in_use
FROM infrastructure.assets a
JOIN infrastructure.systems s ON a.system_id=s.id
JOIN infrastructure.categories c ON s.category_id=c.id
JOIN infrastructure.locations l ON l.id=a.location_id
LEFT JOIN infrastructure.assets parent ON parent.id=a.area_id
WHERE c.code='UTILITIES' AND s.archived_at IS NULL AND c.archived_at IS NULL;
REVOKE ALL ON infrastructure.utility_icons,infrastructure.utility_inventory FROM PUBLIC;
GRANT SELECT ON infrastructure.utility_icons,infrastructure.utility_inventory TO astir_utilities_reader,astir_infra_inspector;

CREATE FUNCTION infrastructure.manage_utility_record(target text, op text, payload jsonb, actor text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $manage$
DECLARE
  sid uuid;
  cid uuid;
  lid uuid;
  parent uuid;
  item infrastructure.assets%ROWTYPE;
  label text := btrim(regexp_replace(payload->>'name','[[:space:]]+',' ','g'));
  note text := nullif(btrim(payload->>'description'),'');
  symbol text := payload->>'icon';
  result text;
BEGIN
  IF session_user <> 'astir_utilities_writer' OR actor IS NULL OR actor !~ '^technician:[0-9]{1,20}$'
    THEN RAISE EXCEPTION 'Invalid writer' USING ERRCODE='42501'; END IF;
  PERFORM set_config('infrastructure.actor_ref',actor,true);
  IF op IN ('SYSTEM','EDIT') AND (label IS NULL OR length(label) NOT BETWEEN 1 AND 160 OR length(note)>2000)
    THEN RAISE EXCEPTION 'Invalid fields' USING ERRCODE='22023'; END IF;
  SELECT id INTO STRICT cid FROM infrastructure.categories WHERE code='UTILITIES' AND archived_at IS NULL FOR SHARE;
  IF op='SYSTEM' THEN
    IF symbol IS NOT NULL AND symbol NOT IN ('air','cold','hot','gas','ac','power','water','fan','box')
      THEN RAISE EXCEPTION 'Invalid icon' USING ERRCODE='22023'; END IF;
    IF target IS NULL THEN
      INSERT INTO infrastructure.systems(category_id,name,description,icon)
        VALUES(cid,label,note,symbol) RETURNING code INTO result;
    ELSE
      UPDATE infrastructure.systems SET name=label,description=note,icon=symbol
        WHERE code=target AND category_id=cid AND archived_at IS NULL AND xmin::text=payload->>'revision'
        RETURNING code INTO result;
      IF NOT FOUND THEN RAISE EXCEPTION 'System changed' USING ERRCODE='P5201'; END IF;
    END IF;
    RETURN result;
  END IF;

  SELECT id INTO sid FROM infrastructure.systems WHERE code=target AND category_id=cid AND archived_at IS NULL FOR UPDATE;
  SELECT a.* INTO item FROM infrastructure.assets a WHERE a.system_id=sid AND a.code=payload->>'code'
    AND a.xmin::text=payload->>'revision' AND (a.archived_at IS NOT NULL)=(op='RESTORE') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record changed' USING ERRCODE='P5201'; END IF;

  IF op='ARCHIVE' THEN
    IF EXISTS (SELECT FROM infrastructure.assets WHERE area_id=item.id AND archived_at IS NULL)
      THEN RAISE EXCEPTION 'Area in use' USING ERRCODE='P5401'; END IF;
    UPDATE infrastructure.assets SET archived_at=clock_timestamp() WHERE id=item.id;
  ELSIF op='RESTORE' THEN
    IF NOT EXISTS (SELECT FROM infrastructure.system_locations WHERE active_system_id=sid AND active_location_id=item.location_id)
      THEN RAISE EXCEPTION 'Link missing' USING ERRCODE='P5301'; END IF;
    IF item.area_id IS NOT NULL AND NOT EXISTS (SELECT FROM infrastructure.assets WHERE active_area_key=item.area_id)
      THEN RAISE EXCEPTION 'Restore parent first' USING ERRCODE='P5402'; END IF;
    UPDATE infrastructure.assets SET archived_at=NULL WHERE id=item.id;
  ELSIF op='EDIT' THEN
    SELECT l.id INTO lid FROM infrastructure.locations l JOIN infrastructure.system_locations m
      ON m.active_location_id=l.id WHERE m.active_system_id=sid AND l.code=payload->>'location';
    IF NOT FOUND THEN RAISE EXCEPTION 'Link missing' USING ERRCODE='P5301'; END IF;
    IF item.kind='AREA' THEN
      IF lid<>item.location_id AND EXISTS (SELECT FROM infrastructure.assets WHERE area_id=item.id)
        THEN RAISE EXCEPTION 'Linked equipment' USING ERRCODE='P5403'; END IF;
      UPDATE infrastructure.assets SET location_id=lid,name=label,description=note,bounds=payload->>'bounds'
        WHERE id=item.id;
    ELSE
      IF payload->>'area' IS NOT NULL THEN
        SELECT id INTO parent FROM infrastructure.assets WHERE system_id=sid AND location_id=lid
          AND code=payload->>'area' AND active_area_key IS NOT NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid area' USING ERRCODE='P5301'; END IF;
      END IF;
      UPDATE infrastructure.assets SET location_id=lid,name=label,description=note,
        equipment_type=payload->>'equipmentType',maker=payload->>'maker',model=payload->>'model',
        serial_number=payload->>'serial',area_id=parent WHERE id=item.id;
    END IF;
  ELSE
    RAISE EXCEPTION 'Unknown operation' USING ERRCODE='22023';
  END IF;
  RETURN item.code;
END
$manage$;
REVOKE ALL ON FUNCTION infrastructure.manage_utility_record(text,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION infrastructure.manage_utility_record(text,text,jsonb,text) TO astir_utilities_writer;`;
  const after=previous.replace("04 six functions","04 seven functions")
    .replace("'log_change','name_key'","'log_change','manage_utility_record','name_key'")
    .replaceAll("'utility_locations','utility_mapping'","'utility_locations','utility_mapping','utility_icons','utility_inventory'")
    .replace("'))=10","'))=12")
    .replace("'save_utility_system','apply_utility_mapping'","'save_utility_system','apply_utility_mapping','manage_utility_record'")
    + `
UNION ALL SELECT '14 inventory views', (
 SELECT count(*)=2 FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
 AND relname IN ('utility_icons','utility_inventory') AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '15 inventory writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
 AND proname='manage_utility_record' AND proargtypes='25 25 3802 25'::oidvector
 AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))`;
  output('059_inventory.up.sql',bundle(false,{title:'Install Utilities inventory editing, archive, restore and system icons',rotated:true,pre:previous,sql,after}));
  output('060_inventory.verify.sql',`-- Read only. PROD NEW after 059. Expect 20 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
  output('059_inventory.down.sql',bundle(false,{title:'Remove 5.4 interfaces only after disabling them. Preserve data and history',
    rotated:true,pre:after,after:previous,sql:`DROP FUNCTION infrastructure.manage_utility_record(text,text,jsonb,text) RESTRICT;
DROP VIEW infrastructure.utility_icons,infrastructure.utility_inventory RESTRICT;`}));
  require('./profiles.cjs')({bundle,output,previous:after});
};
