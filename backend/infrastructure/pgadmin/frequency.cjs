// Preserve the installed 065 writer and its permissions. Only change recurrence.
module.exports=({bundle,output,previous})=>{
 const base=require('node:fs').readFileSync(require('node:path').join(__dirname,'065_preventive.up.sql'),'utf8').replaceAll('\r\n','\n');
 const views=base.slice(base.indexOf('CREATE VIEW infrastructure.utility_preventive'),base.indexOf('CREATE FUNCTION infrastructure.guard_preventive'));
 const writer=base.slice(base.indexOf('CREATE FUNCTION infrastructure.save_preventive'),base.indexOf('REVOKE ALL ON infrastructure.preventive_plans'))
   .replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
 const date="(p.first_due+make_interval(months=>p.months*p.cycle))::date";
 const next=writer.replace('title,months,first_due','title,months,frequency_hours,first_due')
   .replace("(p->>'months')::int,","(p->>'months')::int,(p->>'frequency_hours')::int,")
   .replace(' following date;', ' following date;\n closed timestamptz;')
   .replace(/   -- Always anchor[^\n]*\n   following:=[^;]+;/,`   closed:=clock_timestamp();
   -- Use the local completion day for hours and the original anchor for calendar months.
   following:=CASE WHEN prior.frequency_hours IS NOT NULL THEN
     (closed AT TIME ZONE 'Europe/Athens')::date + round(prior.frequency_hours::numeric*7/120)::int
     ELSE (prior.first_due+make_interval(months=>prior.months*prior.cycle))::date END;`)
   .replace('steps,target_label)','steps,target_label,closed_at,frequency_hours)')
   .replace('following,checklist,label)','following,checklist,label,closed,prior.frequency_hours)');
 const projected=views.replaceAll('CREATE VIEW','CREATE OR REPLACE VIEW')
   .replace(date+' AS next_due',date+' AS next_due,p.frequency_hours')
   .replace('v.closed_at,v.target_label','v.closed_at,v.target_label,v.frequency_hours');
 if(!next.includes('closed:=')||!next.includes('closed,prior.frequency_hours')||!projected.includes('next_due,p.frequency_hours'))throw Error('Unexpected 065 schedule definition');
 const pre=previous+`
UNION ALL SELECT '32 calendar only', NOT EXISTS (SELECT FROM pg_attribute
 WHERE attrelid=(SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='preventive_plans')
 AND attname='frequency_hours' AND NOT attisdropped)`;
 const after=previous+`
UNION ALL SELECT '32 frequency columns', (SELECT count(*)=4 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname IN ('preventive_plans','preventive_visits','utility_preventive','utility_visits')
 AND a.attname='frequency_hours' AND a.atttypid='int'::regtype AND NOT a.attisdropped)
UNION ALL SELECT '33 recurrence guards', (SELECT count(*)=2 FROM pg_constraint JOIN pg_class c ON c.oid=conrelid
 WHERE c.relnamespace='infrastructure'::regnamespace AND (c.relname,conname) IN (('preventive_plans','preventive_one_frequency'),
 ('preventive_visits','preventive_visit_schedule')) AND convalidated)
UNION ALL SELECT '34 completion scheduling', EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
 AND proname='save_preventive' AND prosrc LIKE '%prior.frequency_hours::numeric*7/120%' AND prosrc LIKE '%prior.months*prior.cycle%')`;
 const sql=`
ALTER TABLE infrastructure.preventive_plans
 ADD COLUMN frequency_hours integer, ALTER COLUMN months DROP NOT NULL,
 ADD CONSTRAINT preventive_one_frequency CHECK (
   (months IS NOT NULL AND frequency_hours IS NULL) OR
   (months IS NULL AND frequency_hours IS NOT NULL AND frequency_hours>0));
ALTER TABLE infrastructure.preventive_visits
 ADD COLUMN frequency_hours integer, DROP CONSTRAINT preventive_visits_check,
 ADD CONSTRAINT preventive_visit_schedule CHECK (CASE WHEN frequency_hours IS NULL THEN next_due>due
   ELSE frequency_hours>0 AND next_due=(closed_at AT TIME ZONE 'Europe/Athens')::date
     + round(frequency_hours::numeric*7/120)::int END);
${projected}
${next}`;
 output('073_frequency.up.sql',bundle(false,{title:'Utilities PM and PP working hours',rotated:true,pre,after,sql}));
 output('074_frequency.verify.sql',`-- Read only. Expect 39 OK rows after 073.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('073_frequency.down.sql',bundle(false,{title:'Return to months only before first hourly use',rotated:true,pre:after,after:pre,sql:`
LOCK TABLE infrastructure.preventive_plans,infrastructure.preventive_visits IN ACCESS EXCLUSIVE MODE;
DO $empty$ BEGIN
 IF EXISTS(SELECT FROM infrastructure.preventive_plans WHERE frequency_hours IS NOT NULL)
 OR EXISTS(SELECT FROM infrastructure.preventive_visits WHERE frequency_hours IS NOT NULL)
 THEN RAISE EXCEPTION 'Hourly records exist. Keep the scheduling upgrade installed.'; END IF;
END $empty$;
DROP VIEW infrastructure.utility_visits RESTRICT;
DROP VIEW infrastructure.utility_preventive RESTRICT;
ALTER TABLE infrastructure.preventive_visits DROP CONSTRAINT preventive_visit_schedule,
 DROP COLUMN frequency_hours, ADD CONSTRAINT preventive_visits_check CHECK(next_due>due);
ALTER TABLE infrastructure.preventive_plans DROP CONSTRAINT preventive_one_frequency,
 DROP COLUMN frequency_hours, ALTER COLUMN months SET NOT NULL;
${views}
REVOKE ALL ON infrastructure.utility_preventive,infrastructure.utility_visits FROM PUBLIC;
GRANT SELECT ON infrastructure.utility_preventive,infrastructure.utility_visits TO astir_utilities_reader,astir_infra_inspector;
${writer}`}));
 require('./asset-link.cjs')({bundle,output,previous:after});
};
