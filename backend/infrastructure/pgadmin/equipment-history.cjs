module.exports=({bundle,output,previous})=>{
 const sql=`
CREATE VIEW infrastructure.utility_history_links WITH (security_barrier=true) AS
 SELECT s.code AS system_code,a.code,a.xmin::text AS revision,
        m.production_id,m.serial_number,m.model AS production_model
 FROM infrastructure.production_asset_links m
 JOIN infrastructure.assets a ON a.id=m.equipment_id
 JOIN infrastructure.systems s ON s.id=a.system_id
 JOIN infrastructure.categories c ON c.id=s.category_id
 JOIN infrastructure.locations l ON l.id=a.location_id
 JOIN infrastructure.system_locations pair ON pair.system_id=s.id AND pair.location_id=l.id
 WHERE m.stage='STAGED' AND c.code='UTILITIES' AND a.kind='EQUIPMENT'
   AND a.serial_number=m.serial_number AND btrim(m.serial_number) NOT IN ('','0000')
   AND a.archived_at IS NULL AND s.archived_at IS NULL AND c.archived_at IS NULL
   AND l.archived_at IS NULL AND pair.archived_at IS NULL;
REVOKE ALL ON infrastructure.utility_history_links FROM PUBLIC;
GRANT SELECT ON infrastructure.utility_history_links TO astir_utilities_reader;`;
 const after=previous.replaceAll("('utility_systems','utility_assets','utility_locations','utility_mapping','utility_icons','utility_inventory','utility_profiles','utility_planned','utility_preventive','utility_visits','utility_breakdowns')",
   "('utility_systems','utility_assets','utility_locations','utility_mapping','utility_icons','utility_inventory','utility_profiles','utility_planned','utility_preventive','utility_visits','utility_breakdowns','utility_history_links')")+`
UNION ALL SELECT '36 read-only history links', EXISTS (
 SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_history_links'
 AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT')
 AND NOT has_table_privilege('astir_utilities_reader',oid,'INSERT,UPDATE,DELETE'))`;
 output('082_equipment_history.up.sql',bundle(false,{title:'Enable read-only equipment identity lookup',rotated:true,pre:previous,after,sql}));
 output('083_equipment_history.verify.sql',`-- PROD NEW. Read only. Expect 41 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('082_equipment_history.down.sql',bundle(false,{title:'After disabling history, remove only its lookup view',rotated:true,pre:after,after:previous,
   sql:'DROP VIEW infrastructure.utility_history_links RESTRICT;'}));
 return require('./pp-completion.cjs')({bundle,output,previous:after});
};
