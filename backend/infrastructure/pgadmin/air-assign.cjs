module.exports=({previous,bundle,output,updated})=>{
 const writer=updated.replace("  IF op IN ('DONE','UNDO') THEN",`  IF op='ASSIGN' THEN
   idx:=(p->>'index')::int;
   IF idx IS NULL OR idx < -1 OR idx>=jsonb_array_length(checklist)
      OR NOT (p ? 'person') OR (p->>'person' IS NOT NULL AND
        ((p->>'person')::int<=0 OR nullif(btrim(p->>'name'),'') IS NULL))
      OR NOT EXISTS(SELECT FROM jsonb_array_elements(checklist) WITH ORDINALITY t(x,i)
         WHERE (idx=-1 OR idx=i-1) AND NOT (x ? 'log'))
   THEN RAISE EXCEPTION 'Invalid assignment' USING ERRCODE='P5201'; END IF;
   SELECT jsonb_agg(CASE WHEN x ? 'log' OR (idx<>-1 AND idx<>i-1) THEN x
     WHEN p->>'person' IS NULL THEN x-'assignee'-'assigned_name'
     ELSE x||jsonb_build_object('assignee',(p->>'person')::int,'assigned_name',p->>'name')
     END ORDER BY i) INTO checklist FROM jsonb_array_elements(checklist) WITH ORDINALITY t(x,i);
  ELSIF op IN ('DONE','UNDO') THEN`)
 .replace("   IF op='DONE' THEN",`   IF p->>'own'='true' AND (checklist->idx->>'assignee' IS DISTINCT FROM p->>'person'
      OR actor IS DISTINCT FROM ('technician:'||(p->>'person')))
   THEN RAISE EXCEPTION 'Changed assignment' USING ERRCODE='P5201'; END IF;
   IF op='DONE' THEN`)
 .replace("jsonb_agg(value-'log' ORDER BY ordinality)",`jsonb_agg((value-'log'-'next_template')||coalesce(value->'next_template','{}'::jsonb) ORDER BY ordinality)`);
 if(!writer.includes("op='ASSIGN'")||!writer.includes('Changed assignment')||!writer.includes('next_template'))throw Error("Writer source drift");
 const after=previous+`
UNION ALL SELECT '38 preventive assignment and rollover',EXISTS(SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND prosrc LIKE '%ASSIGN%' AND prosrc LIKE '%Changed assignment%' AND prosrc LIKE '%next_template%')`;
 const config={rotated:true,pre:previous,after};
 output("091_assign.up.sql",bundle(false,{...config,title:"Utilities preventive assignments and rollover",sql:writer}));
 output("091_assign.down.sql",bundle(false,{rotated:true,pre:after,after:previous,title:"Remove assignment writer only before use",
   sql:`LOCK TABLE infrastructure.preventive_plans IN SHARE ROW EXCLUSIVE MODE;
   DO $guard$ BEGIN IF EXISTS(SELECT FROM infrastructure.preventive_plans p,
     jsonb_array_elements(p.steps) x WHERE x ? 'assignee' OR x ? 'next_template')
   OR EXISTS(SELECT FROM infrastructure.audit_events WHERE changes->>'batch'='AIR-093')
   THEN RAISE EXCEPTION 'Assignments or migration present'; END IF; END $guard$;
   ${updated}`}));
 output("092_assign.verify.sql",`-- PROD NEW. 43 OK.
 SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
 ${after}
 ) checks ORDER BY check_name;`);
 require('./air-cutover.cjs')({previous:after,bundle,output});
 require('./execution.cjs')({previous:after,bundle,output,writer});
 require('./air-receivers.cjs')({previous:after,bundle,output});
};
