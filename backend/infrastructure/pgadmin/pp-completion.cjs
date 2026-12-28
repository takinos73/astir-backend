module.exports=({bundle,output,previous})=>{
 const read=name=>require('node:fs').readFileSync(require('node:path').join(__dirname,name),'utf8').replaceAll('\r\n','\n');
 const base=read('073_frequency.up.sql');
 const view=base.slice(base.indexOf('CREATE OR REPLACE VIEW infrastructure.utility_preventive'),base.indexOf('CREATE OR REPLACE VIEW infrastructure.utility_visits'));
 const writer=base.slice(base.indexOf('CREATE OR REPLACE FUNCTION infrastructure.save_preventive'),base.indexOf('END $save$;')+12);
 const projected=view.replace('(p.first_due+',`CASE WHEN p.kind='PP' AND p.months IS NOT NULL THEN
     (SELECT CASE WHEN count(*)=count(x->'log'->>'at') THEN
       ((max((x->'log'->>'at')::timestamptz) AT TIME ZONE 'Europe/Athens')::date + make_interval(months=>p.months))::date END
      FROM jsonb_array_elements(p.steps) x)
     ELSE (p.first_due+`).replace('::date AS next_due','::date END AS next_due');
 const updated=writer.replace(' closed timestamptz;', ' closed timestamptz;\n completed_day date;')
   .replace('   -- Use the local completion day for hours and the original anchor for calendar months.',`   -- Calendar packages recur from the final execution, even if closed later.
   IF prior.kind='PP' AND prior.months IS NOT NULL THEN
     SELECT (max((x->'log'->>'at')::timestamptz) AT TIME ZONE 'Europe/Athens')::date INTO completed_day
       FROM jsonb_array_elements(checklist) x;
     IF completed_day IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(checklist) x
       WHERE x->'log'->>'at' IS NULL OR (x->'log'->>'at')::timestamptz>closed)
     THEN RAISE EXCEPTION 'Missing or future execution' USING ERRCODE='P6302'; END IF;
   END IF;`)
   .replace('     ELSE (prior.first_due+',`     WHEN completed_day IS NOT NULL THEN (completed_day+make_interval(months=>prior.months))::date
     ELSE (prior.first_due+`)
   .replace('   INSERT INTO infrastructure.preventive_visits',`   IF completed_day IS NOT NULL AND (following=prior.due OR EXISTS(
     SELECT FROM infrastructure.preventive_visits WHERE plan_id=pid AND due=following))
   THEN RAISE EXCEPTION 'Duplicate PP cycle' USING ERRCODE='P6302'; END IF;
   INSERT INTO infrastructure.preventive_visits`)
   .replace('closed_at,frequency_hours)','closed_at,frequency_hours,completion_day,interval_months)')
   .replace('closed,prior.frequency_hours)','closed,prior.frequency_hours,completed_day,CASE WHEN completed_day IS NOT NULL THEN prior.months END)');
 if(!updated.includes('completed_day+make_interval')||!updated.includes('completed_day,CASE')||!projected.includes('END AS next_due'))throw Error('Unexpected recurrence SQL');
 const after=previous+`
UNION ALL SELECT '37 calendar PP from final execution', EXISTS(
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND prosrc LIKE '%completed_day+make_interval%' AND prosrc LIKE '%Duplicate PP cycle%')
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=(SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='preventive_visits')
   AND attname='completion_day' AND NOT attisdropped)
 AND EXISTS(SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_preventive'
   AND pg_get_viewdef(oid) LIKE '%Europe/Athens%')`;
 const change='ALTER TABLE infrastructure.preventive_visits DROP CONSTRAINT preventive_visit_schedule,';
 const legacy=`CASE WHEN frequency_hours IS NULL THEN next_due>due
   ELSE frequency_hours>0 AND next_due=(closed_at AT TIME ZONE 'Europe/Athens')::date
    + round(frequency_hours::numeric*7/120)::int END`;
 const sql=`${change}
 ADD COLUMN completion_day date, ADD COLUMN interval_months integer,
 ADD CONSTRAINT preventive_visit_schedule CHECK(CASE WHEN completion_day IS NULL THEN
   interval_months IS NULL AND (${legacy})
 ELSE frequency_hours IS NULL AND interval_months IS NOT NULL AND interval_months BETWEEN 1 AND 120
   AND next_due<>due AND next_due=(completion_day+make_interval(months=>interval_months))::date END);
 ${projected}
 ${updated}`;
 output('085_pp_completion.up.sql',bundle(false,{title:'Calendar PP from last execution',rotated:true,pre:previous,after,sql}));
 output('086_pp_completion.verify.sql',`-- PROD NEW. Read only. Expect 42 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('085_pp_completion.down.sql',bundle(false,{title:'Restore calendar PP before any new close',rotated:true,pre:after,after:previous,
 sql:`LOCK TABLE infrastructure.preventive_visits IN ACCESS EXCLUSIVE MODE;
 DO $guard$ BEGIN IF EXISTS(SELECT FROM infrastructure.preventive_visits WHERE completion_day IS NOT NULL)
 THEN RAISE EXCEPTION 'New PP history present. Stop.'; END IF; END $guard$;
 ${change} DROP COLUMN completion_day,DROP COLUMN interval_months,ADD CONSTRAINT preventive_visit_schedule CHECK(${legacy});
 ${view}
 ${writer}`}));
 require('./air-assign.cjs')({previous:after,bundle,output,updated});
 return after;
};
