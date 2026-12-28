-- PROD NEW / astircmms. SELECT only. Compare the open work with the next template by position.
-- Do not infer six changed tasks from the six package-level warnings in 089.
WITH package AS (
 SELECT v.id, v.definition_snapshot->'tasks' AS original, p.tasks AS latest,
        v.definition_snapshot->>'interval_months' AS old_months,p.interval_months AS new_months,
        v.cycle_due_date, a.next_due_date
 FROM public.preventive_package_visits v
 JOIN public.preventive_package_assignments a ON a.id=v.assignment_id
 JOIN public.preventive_packages p ON p.id=a.package_id
 JOIN public.assets m ON m.id=a.asset_id
 JOIN public.lines l ON l.id=m.line_id
 WHERE v.id=13 AND p.id=17 AND m.id=2 AND btrim(m.serial_number::text)='3015'
   AND btrim(m.model)='CSDX 137' AND upper(btrim(l.name))='AIR STATION'
   AND m.active AND v.closed_at IS NULL AND p.archived_at IS NULL
), live AS (
 SELECT x.task_order AS pos,t.id,t.status,t.deleted_at,t.asset_id,
   jsonb_build_object('task',t.task,'section',t.section,'unit',t.unit,'impact',t.impact,
     'duration_min',t.duration_min,'notes',t.notes) AS item
 FROM package p JOIN public.preventive_package_visit_tasks x ON x.visit_id=p.id
 LEFT JOIN public.maintenance_tasks t ON t.id=x.task_id
), positions AS (
 SELECT pos FROM live UNION
 SELECT generate_series(1,jsonb_array_length(original)) FROM package UNION
 SELECT generate_series(1,jsonb_array_length(latest)) FROM package
), steps AS (
 SELECT k.pos,j.id,j.item,j.status,j.deleted_at,j.asset_id,
   p.original->(k.pos::int-1) AS old_step,p.latest->(k.pos::int-1) AS new_step,
   p.old_months,p.new_months,p.cycle_due_date,p.next_due_date,
   count(*) OVER(PARTITION BY k.pos) AS occurrences
 FROM (VALUES(1)) anchor(n) LEFT JOIN package p ON true
 LEFT JOIN positions k ON true LEFT JOIN live j ON j.pos=k.pos
), compared AS (
 SELECT s.*,ARRAY(
   SELECT key FROM unnest(ARRAY['task','section','unit','duration_min','impact','notes']) key
   WHERE CASE key WHEN 'impact' THEN coalesce(item->>key,'normal') IS DISTINCT FROM coalesce(new_step->>key,'normal')
    WHEN 'notes' THEN coalesce(item->>key,'') IS DISTINCT FROM coalesce(new_step->>key,'')
    ELSE item->>key IS DISTINCT FROM new_step->>key END
 ) AS differences,
 ARRAY(SELECT key FROM jsonb_object_keys(coalesce(old_step,'{}')||coalesce(new_step,'{}')) key
       WHERE old_step->key IS DISTINCT FROM new_step->key ORDER BY key) AS template_keys
 FROM steps s
)
SELECT CASE WHEN pos IS NULL OR pos<1 OR occurrences<>1 OR cycle_due_date IS DISTINCT FROM next_due_date THEN 'REVIEW'
  WHEN item IS NULL THEN 'NEXT ONLY'
  WHEN asset_id IS DISTINCT FROM 2 OR status IS DISTINCT FROM 'Planned' OR deleted_at IS NOT NULL THEN 'REVIEW'
  WHEN new_step IS NULL THEN 'CURRENT ONLY'
  WHEN cardinality(differences)>0 THEN 'DIFFERENT'
  WHEN old_step IS NULL THEN 'NO SNAPSHOT'
  ELSE 'SAME FIELDS' END AS comparison,
 pos,id AS task_id,old_months,new_months,template_keys,differences,
 item-'notes' AS current_step,new_step-'notes' AS next_step,
 nullif(item->>'notes','') IS NOT NULL AS current_notes,
 nullif(new_step->>'notes','') IS NOT NULL AS next_notes
FROM compared ORDER BY pos,id;
