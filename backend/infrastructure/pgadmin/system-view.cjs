// Phase 5.1. The Render login assumes the original creator at connection time.
// Keep the original grants, memberships and systems view intact.
module.exports = ({bundle, output, previous}) => {
  const marker = "ASTIR Utilities inventory 051";
  const updated = previous
    .replace("o.relname='utility_systems'", "o.relname IN ('utility_systems','utility_assets')")
    .replace("c.relname <> 'utility_systems'", "c.relname NOT IN ('utility_systems','utility_assets')");
  if (updated === previous) throw Error("Reader checks need updating");
  const after = updated + `
UNION ALL SELECT '11 Utilities inventory view', EXISTS (
  SELECT FROM pg_catalog.pg_class v WHERE v.relnamespace='infrastructure'::regnamespace
    AND v.relname='utility_assets' AND v.relkind='v'
    AND v.relowner='astir_infra_owner'::regrole AND 'security_barrier=true'=ANY(v.reloptions)
    AND obj_description(v.oid,'pg_class')='${marker}'
    AND has_table_privilege('astir_utilities_reader',v.oid,'SELECT')
    AND NOT has_any_column_privilege('astir_utilities_reader',v.oid,'INSERT,UPDATE,REFERENCES')
    AND NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=v.oid AND a.attacl IS NOT NULL)
)`;
  const sql = `CREATE VIEW infrastructure.utility_assets WITH (security_barrier=true) AS
SELECT s.code AS system_code, a.code, a.kind, a.name, a.description,
       a.equipment_type, a.maker, a.model, a.serial_number, a.bounds,
       l.code AS location_code, l.name AS location_name, parent.name AS area_name
FROM infrastructure.assets a
JOIN infrastructure.systems s ON s.id=a.system_id AND s.category_id=a.category_id
JOIN infrastructure.categories c ON c.id=s.category_id
JOIN infrastructure.locations l ON l.id=a.location_id
LEFT JOIN infrastructure.assets parent ON parent.id=a.area_id AND parent.kind='AREA'
  AND parent.category_id=c.id AND parent.location_id=l.id AND parent.archived_at IS NULL
WHERE c.code='UTILITIES' AND c.archived_at IS NULL AND s.archived_at IS NULL
  AND a.archived_at IS NULL AND l.archived_at IS NULL;
COMMENT ON VIEW infrastructure.utility_assets IS '${marker}';
GRANT SELECT ON infrastructure.utility_assets TO astir_utilities_reader;`;
  output('051_system_view.up.sql',bundle(false,{
    title:'Add read-only Utilities inventory view after credential rotation',
    rotated:true,pre:previous,sql,after
  }));
  output('051_system_view.down.sql',bundle(false,{
    title:'Remove only the 051 inventory view',
    rotated:true,pre:after,sql:'DROP VIEW infrastructure.utility_assets RESTRICT;',after:previous
  }));
  output('052_system_view.verify.sql',`-- Read only. Use with the new Render login after 051. Expect 14 OK rows.
SELECT check_name, CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
  require('./inspector.cjs')({bundle,output,previous:after});
};
