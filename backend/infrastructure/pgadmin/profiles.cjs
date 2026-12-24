// Optional Utilities profile storage. Never copy image bytes into the audit journal.
module.exports=({bundle,output,previous})=>{
  const sql=`CREATE TABLE infrastructure.asset_profiles (
  asset_id uuid PRIMARY KEY REFERENCES infrastructure.assets(id) ON DELETE RESTRICT,
  installed_on date,
  operating_state text CHECK (operating_state IN ('ACTIVE','IDLE','OUT_OF_SERVICE')),
  specifications text CHECK (length(specifications)<=4000),
  photo bytea CHECK (octet_length(photo) BETWEEN 4 AND 358400 AND
    substring(photo from 1 for 3)=decode('ffd8ff','hex') AND
    substring(photo from octet_length(photo)-1)=decode('ffd9','hex')),
  version integer NOT NULL CHECK (version>0)
);
CREATE VIEW infrastructure.utility_profiles WITH (security_barrier=true) AS
 SELECT s.code AS system_code,a.code,a.xmin::text AS revision,
   to_char(p.installed_on,'YYYY-MM-DD') AS installed,p.operating_state AS state,
   p.specifications AS specs,coalesce(p.version,0) AS version,
   replace(encode(p.photo,'base64'),chr(10),'') AS photo
 FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
 JOIN infrastructure.categories c ON c.id=s.category_id
 LEFT JOIN infrastructure.asset_profiles p ON p.asset_id=a.id
 WHERE a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL AND c.code='UTILITIES';
REVOKE ALL ON infrastructure.asset_profiles,infrastructure.utility_profiles FROM PUBLIC;
GRANT SELECT ON infrastructure.utility_profiles TO astir_utilities_reader,astir_infra_inspector;
GRANT SELECT ON infrastructure.asset_profiles TO astir_infra_inspector;

CREATE FUNCTION infrastructure.save_utility_profile(target text, item_code text, payload jsonb, actor text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $profile$
DECLARE
  item infrastructure.assets%ROWTYPE;
  old_version integer;
  prior jsonb;
  saved jsonb;
  image bytea;
BEGIN
  IF session_user <> 'astir_utilities_writer' OR actor IS NULL OR actor !~ '^technician:[0-9]{1,20}$'
    THEN RAISE EXCEPTION 'Invalid writer' USING ERRCODE='42501'; END IF;
  SELECT a.* INTO item FROM infrastructure.assets a JOIN infrastructure.systems s ON s.id=a.system_id
    JOIN infrastructure.categories c ON c.id=s.category_id
    WHERE a.code=item_code AND s.code=target AND c.code='UTILITIES'
      AND a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL
      AND a.xmin::text=payload->>'revision' FOR UPDATE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale asset' USING ERRCODE='P5201'; END IF;
  SELECT version,jsonb_build_object('installed',installed_on,'state',operating_state,
    'specs',specifications,'has_photo',photo IS NOT NULL,'version',version),photo
    INTO old_version,prior,image FROM infrastructure.asset_profiles WHERE asset_id=item.id;
  old_version:=coalesce(old_version,0);
  IF old_version::text IS DISTINCT FROM payload->>'version'
    THEN RAISE EXCEPTION 'Stale profile' USING ERRCODE='P5201'; END IF;
  IF item.kind='AREA' AND (payload->>'installed' IS NOT NULL OR payload->>'state' IS NOT NULL)
    THEN RAISE EXCEPTION 'Not equipment' USING ERRCODE='22023'; END IF;
  IF payload ? 'photo' THEN image:=decode(payload->>'photo','base64'); END IF;
  INSERT INTO infrastructure.asset_profiles AS p(asset_id,installed_on,operating_state,specifications,photo,version)
    VALUES(item.id,(payload->>'installed')::date,payload->>'state',nullif(btrim(payload->>'specs'),''),image,old_version+1)
    ON CONFLICT(asset_id) DO UPDATE SET installed_on=excluded.installed_on,operating_state=excluded.operating_state,
      specifications=excluded.specifications,photo=excluded.photo,version=excluded.version
    RETURNING jsonb_build_object('installed',installed_on,'state',operating_state,'specs',specifications,
      'has_photo',photo IS NOT NULL,'version',version,'photo_changed',payload ? 'photo') INTO saved;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
    VALUES(actor,'assets',item.id,'UPDATE',jsonb_build_object(
      'before',to_jsonb(item)||jsonb_build_object('profile',prior),
      'after',to_jsonb(item)||jsonb_build_object('profile',saved)));
  RETURN old_version+1;
END
$profile$;
REVOKE ALL ON FUNCTION infrastructure.save_utility_profile(text,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION infrastructure.save_utility_profile(text,text,jsonb,text) TO astir_utilities_writer;`;
  const after=previous.replace("02 six registry tables","02 seven registry tables")
    .replace("ARRAY['assets','audit_events'","ARRAY['asset_profiles','assets','audit_events'")
    .replace("04 seven functions","04 eight functions")
    .replace("'reject_change','save_utility_system'","'reject_change','save_utility_profile','save_utility_system'")
    .replaceAll("'utility_mapping','utility_icons','utility_inventory'","'utility_mapping','utility_icons','utility_inventory','utility_profiles'")
    .replaceAll("('assets','audit_events','categories','locations','systems','system_locations','utility_systems'","('asset_profiles','assets','audit_events','categories','locations','systems','system_locations','utility_systems'")
    .replace("'))=12","'))=14")
    .replace("'apply_utility_mapping','manage_utility_record')","'apply_utility_mapping','manage_utility_record','save_utility_profile')")
    + `
UNION ALL SELECT '16 profile reader', EXISTS (
 SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_profiles'
 AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '17 profile writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_utility_profile'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))`;
  require('./planned.cjs')({bundle,output,previous:after});
  output('061_profiles.up.sql',bundle(false,{title:'Install Utilities profiles',rotated:true,pre:previous,sql,after}));
  output('062_profiles.verify.sql',`-- Read only. PROD NEW after 061. Expect 22 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
  output('061_profiles.down.sql',bundle(false,{title:'Remove empty profiles only',rotated:true,pre:after,after:previous,sql:`
LOCK TABLE infrastructure.asset_profiles IN ACCESS EXCLUSIVE MODE;
DO $empty$ BEGIN
  IF EXISTS(SELECT FROM infrastructure.asset_profiles) THEN RAISE EXCEPTION 'Profiles exist. Disable feature only.'; END IF;
END $empty$;
DROP FUNCTION infrastructure.save_utility_profile(text,text,jsonb,text) RESTRICT;
DROP VIEW infrastructure.utility_profiles RESTRICT;
DROP TABLE infrastructure.asset_profiles RESTRICT;`}));
};
