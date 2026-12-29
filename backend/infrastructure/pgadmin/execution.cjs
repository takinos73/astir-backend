// Generate standalone pgAdmin migrations from the two installed writer definitions.
module.exports=({previous,bundle,output,writer})=>{
 const old=require("node:fs").readFileSync(__dirname+"/063_planned.up.sql","utf8")
   .match(/CREATE FUNCTION infrastructure\.save_planned[\s\S]+?END \$planned\$;/)[0].replace("CREATE FUNCTION","CREATE OR REPLACE FUNCTION");
 const time=`executed:=coalesce((p->>'executedAt')::timestamptz,clock_timestamp());
   IF NOT isfinite(executed) OR executed>clock_timestamp() OR executed<'1900-01-01'::timestamptz
      OR (p->>'own'='true' AND executed<clock_timestamp()-interval '168 hours')
   THEN RAISE EXCEPTION 'Invalid execution date' USING ERRCODE='P6303'; END IF;`;
 const planned=old.replace(" aid uuid;"," executed timestamptz;\n aid uuid;")
 .replace("ELSIF op='DONE' THEN",`ELSIF op='DONE' THEN
   ${time}
   IF p->>'own'='true' AND (prior.assignee IS DISTINCT FROM (p->>'person')::int
     OR actor IS DISTINCT FROM ('technician:'||(p->>'person')))
   THEN RAISE EXCEPTION 'Changed assignment' USING ERRCODE='P5201'; END IF;`)
 .replace("finished_at=clock_timestamp()","finished_at=executed");
 const preventive=writer.replace(" completed_day date;",` completed_day date;
 executed timestamptz;
 receipt jsonb;`)
 .replace("  IF op='ASSIGN' THEN",`  IF op='REOPEN' THEN
   IF prior.kind IS DISTINCT FROM p->>'kind' OR prior.cycle-1 IS DISTINCT FROM (p->>'cycle')::int
      OR NOT (coalesce(p->>'actorRole','')='admin' OR (p->>'actorRole'='planner' AND prior.kind='PM')) IS TRUE
      OR length(btrim(coalesce(p->>'reason',''))) NOT BETWEEN 3 AND 500
      OR EXISTS(SELECT FROM jsonb_array_elements(prior.steps) x WHERE x ? 'log')
   THEN RAISE EXCEPTION 'Cannot reopen cycle' USING ERRCODE='P6304'; END IF;
   SELECT * INTO visit FROM infrastructure.preventive_visits WHERE plan_id=pid AND cycle=prior.cycle-1 FOR UPDATE;
   IF NOT FOUND OR visit.next_due<>prior.due THEN RAISE EXCEPTION 'Missing cycle' USING ERRCODE='P6304'; END IF;
   -- Compare typed snapshots so a different session timezone cannot invalidate the receipt.
   SELECT e.changes INTO receipt FROM infrastructure.audit_events e
    WHERE e.entity_type='preventive_plans' AND e.entity_id=pid
      AND e.changes->>'op'=CASE WHEN prior.kind='PM' THEN 'DONE' ELSE 'CLOSE' END
      AND e.changes->'after'->>'version'=prior.version::text
      AND jsonb_populate_record(NULL::infrastructure.preventive_plans,e.changes->'after') IS NOT DISTINCT FROM prior
      AND jsonb_populate_record(NULL::infrastructure.preventive_visits,e.changes->'visit') IS NOT DISTINCT FROM visit;
   IF receipt IS NULL OR receipt->'before'->>'cycle' IS DISTINCT FROM visit.cycle::text
      OR receipt->'before'->'steps' IS NULL
   THEN RAISE EXCEPTION 'Successor changed' USING ERRCODE='P6304'; END IF;
   DELETE FROM infrastructure.preventive_visits WHERE plan_id=pid AND cycle=visit.cycle;
   UPDATE infrastructure.preventive_plans SET steps=receipt->'before'->'steps',
     cycle=visit.cycle,due=visit.due,version=version+1 WHERE id=pid RETURNING * INTO saved;
   INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
    VALUES(actor,'preventive_plans',pid,'UPDATE',jsonb_build_object('op',op,'reason',btrim(p->>'reason'),
     'role',p->>'actorRole','before',to_jsonb(prior),'after',to_jsonb(saved),'visit',to_jsonb(visit)));
   RETURN saved.number;
  ELSIF op='ASSIGN' THEN`)
 .replace("    checklist:=jsonb_set",`    ${time}
    IF EXISTS(SELECT FROM infrastructure.preventive_visits v, jsonb_array_elements(v.steps) x
      WHERE v.plan_id=pid AND v.cycle=prior.cycle-1 AND (x->'log'->>'at')::timestamptz>=executed)
    THEN RAISE EXCEPTION 'Out of order execution' USING ERRCODE='P6303'; END IF;
    checklist:=jsonb_set`)
 .replace("'at',clock_timestamp()","'at',executed,'recorded_at',clock_timestamp()")
 .replace("   closed:=clock_timestamp();",`   closed:=clock_timestamp();
   IF prior.frequency_hours IS NOT NULL THEN
     SELECT max((x->'log'->>'at')::timestamptz) INTO closed FROM jsonb_array_elements(checklist) x;
   END IF;`);
 if(!planned.includes("finished_at=executed")||!preventive.includes("recorded_at")||!preventive.includes("Successor changed")||!preventive.includes("Out of order"))throw Error("Writer drift");
 const after=previous+`
UNION ALL SELECT '39 actual execution timestamps',2=(SELECT count(*) FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname IN ('save_planned','save_preventive')
 AND prosrc LIKE '%executedAt%' AND prosrc LIKE '%168 hours%')
UNION ALL SELECT '40 latest preventive reversal',EXISTS(SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND prosrc LIKE '%REOPEN%' AND prosrc LIKE '%Successor changed%' AND prosrc LIKE '%recorded_at%')`;
 output("104_execution.up.sql",bundle(false,{rotated:true,pre:previous,after,title:"Actual execution and audited preventive reversal",sql:planned+"\n"+preventive}));
 output("104_execution.down.sql",bundle(false,{rotated:true,pre:after,after:previous,title:"Restore writers after application rollback, retain history",sql:old+"\n"+writer}));
 require("./system-pp.cjs")({previous:after,bundle,output,preventive});
 output("105_execution.verify.sql",`-- PROD NEW. 45 OK.
 SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
 ${after}
 ) checks ORDER BY check_name;`);
};
