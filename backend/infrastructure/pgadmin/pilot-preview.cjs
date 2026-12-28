// Reuse the exact 7.2 baseline. A changed source never yields a partial plan.
module.exports=({source,destination,match,table,output})=>{
 output("084_dsdx243_preview.sql",`-- 7.4.1 PROD NEW. SELECT only. Five previews or a single REVIEW row.
WITH baseline AS (${source}),
pkg AS (
 SELECT v.id,coalesce(v.definition_snapshot->>'title',p.title) AS title,
   v.cycle_due_date AS due,p.interval_months AS months,
   p.tasks IS DISTINCT FROM v.definition_snapshot->'tasks' AS changed,
   a.next_due_date=v.cycle_due_date AND p.archived_at IS NULL AND p.interval_months=12
     AND v.closed_at IS NULL AND a.asset_id=3 AND a.id=13 AND p.id=16 AS valid
 FROM public.preventive_package_visits v
 JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
 JOIN public.preventive_packages p ON p.id=a.package_id WHERE v.id=11
), items AS (
 SELECT t.id,t.task,t.duration_min,t.frequency_hours,x.visit_id,x.task_order,
   coalesce('PP-'||x.visit_id,'PM-'||t.id) AS source_key,
   CASE WHEN x.visit_id IS NULL THEN t.task ELSE p.title END AS title,
   coalesce(p.due,(t.due_date AT TIME ZONE 'Europe/Athens')::date) AS due,
   p.months,t.planned_start_at AT TIME ZONE 'Europe/Athens' AS starts,
   t.due_date AT TIME ZONE 'Europe/Athens' AS ends,
   t.section,t.unit,t.impact,nullif(btrim(t.notes),'') IS NOT NULL AS has_notes,
   (SELECT count(*) FROM public.preventive_rule_attachment_links r WHERE r.task_id=t.id) AS shared_files,
   (SELECT count(*) FROM public.attachments f WHERE f.entity_type='TASK' AND f.entity_id=t.id) AS task_files
 FROM public.maintenance_tasks t
 LEFT JOIN public.preventive_package_visit_tasks x ON x.task_id=t.id
 LEFT JOIN pkg p ON p.id=x.visit_id
 WHERE t.asset_id=3 AND t.deleted_at IS NULL AND t.status IS DISTINCT FROM 'Done'
), plans AS (
 SELECT source_key, CASE WHEN visit_id IS NULL THEN 'PM' ELSE 'PP' END AS kind,
   title,due,frequency_hours,months,sum(duration_min) AS minutes,
   array_agg(id ORDER BY task_order) AS ids,
   jsonb_agg(jsonb_build_object('title',task,'minutes',duration_min) ORDER BY task_order) AS steps,
   jsonb_agg(jsonb_build_object('id',id,'start',starts,'due',ends,'section',section,
    'unit',unit,'impact',impact,'notes_present',has_notes,'shared_files',shared_files,
    'task_files',task_files) ORDER BY task_order) AS source_details
 FROM items GROUP BY source_key,visit_id,title,due,frequency_hours,months
), checks AS (
 SELECT * FROM baseline
 UNION ALL SELECT '07 package definition and assignment',
   EXISTS(SELECT FROM pkg WHERE valid AND NOT changed)
 UNION ALL SELECT '08 complete ordered PP',
   (SELECT array_agg(task_order::int ORDER BY task_order) FROM items WHERE visit_id=11)=ARRAY[1,2,3,4,5]
 UNION ALL SELECT '09 titles and durations',
   NOT EXISTS(SELECT FROM items WHERE coalesce(length(btrim(task)),0) NOT BETWEEN 1 AND 120
    OR coalesce(length(btrim(title)),0) NOT BETWEEN 1 AND 120 OR duration_min NOT BETWEEN 1 AND 9999)
 UNION ALL SELECT '10 five distinct plans and 200 minutes',
   (SELECT count(*)=5 AND count(DISTINCT (kind,lower(btrim(title))))=5
    AND sum(minutes)=200 AND sum(jsonb_array_length(steps))=9 FROM plans)
 UNION ALL SELECT '11 open visit files',
   NOT EXISTS(SELECT FROM public.attachments WHERE entity_type='PREVENTIVE_VISIT' AND entity_id=11)
), gate AS (
 SELECT string_agg(name,', ' ORDER BY name) FILTER(WHERE ok IS NOT TRUE) AS problems FROM checks
)
SELECT CASE WHEN problems IS NULL THEN 'OK' ELSE 'REVIEW' END AS flag,problems,
 source_key,ids,kind,title,due,frequency_hours,months,minutes,steps,source_details
FROM gate LEFT JOIN plans ON problems IS NULL ORDER BY due,source_key;`);
 output("084_dsdx243_target.sql",`-- 7.4.1 INFRASTRUCTURE inspector. SELECT only. Expect five OK.
SELECT name,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${destination}
UNION ALL SELECT '10 staged link and audit',EXISTS(SELECT FROM ${table} m WHERE ${match})
UNION ALL SELECT '11 approved location',EXISTS(
 SELECT FROM ${table} m JOIN infrastructure.assets a ON a.id=m.equipment_id
 JOIN infrastructure.system_locations pair ON pair.system_id=a.system_id AND pair.location_id=a.location_id
 WHERE m.production_id=3 AND pair.archived_at IS NULL)
) results ORDER BY name;`);
};
