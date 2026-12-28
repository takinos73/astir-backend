// Reuse the installed 069 writer. Earlier SQL bundles remain reproducible.
module.exports=({bundle,output,previous,writer})=>{
 const start=writer.indexOf("  ELSIF op='DONE'");
 const end=writer.indexOf("  ELSIF op='RESTORE'",start);
 const update=writer.indexOf("  UPDATE infrastructure.breakdowns SET",end);
 if(start<0||end<0||update<0)throw Error("Missing 069 transitions");
 const log=`
  ELSIF op IN ('DONE','HISTORY_TASK') THEN
   IF op='DONE' THEN
    IF (b.state='IN_PROGRESS' AND idx>=0 AND idx<jsonb_array_length(b.tasks)
        AND NOT (b.tasks->idx ?| ARRAY['done','deleted'])) IS NOT TRUE
    THEN RAISE EXCEPTION 'Invalid pending task' USING ERRCODE='P6402'; END IF;
    period_no:=jsonb_array_length(b.episodes);
   ELSE
    period_no:=(p->>'episode')::integer;
    IF period_no IS NULL OR period_no<0 OR period_no>=jsonb_array_length(b.episodes)
      OR coalesce(length(trim(p->>'title')),0) NOT BETWEEN 1 AND 120
      OR coalesce(length(trim(p->>'name')),0)=0 OR coalesce((p->>'person')::integer,0)<=0
    THEN RAISE EXCEPTION 'Invalid historical task' USING ERRCODE='22023'; END IF;
    idx:=jsonb_array_length(b.tasks);
    b.tasks:=b.tasks||jsonb_build_object('title',p->>'title','name',p->>'name','person',(p->>'person')::integer,
      'logged_by',actor,'historical',true);
   END IF;
   work_start:=(p->>'workStart')::timestamptz;
   work_end:=(p->>'workEnd')::timestamptz;
   IF (isfinite(work_start) AND isfinite(work_end) AND work_end<=clock_timestamp()
       AND work_start<work_end AND extract(epoch FROM work_end-work_start) BETWEEN 60 AND 599940
       AND mod(extract(epoch FROM work_end-work_start),60)=0
       AND length(trim(p->>'note')) BETWEEN 1 AND 1000) IS NOT TRUE
   THEN RAISE EXCEPTION 'Invalid work interval' USING ERRCODE='P6410'; END IF;
   b.tasks:=jsonb_set(b.tasks,ARRAY[idx::text,'done'],details||jsonb_build_object(
     'episode',period_no,'workStart',work_start,'workEnd',work_end,
     'minutes',(extract(epoch FROM work_end-work_start)/60)::integer));
`;
 const validate=`
  -- Validate the resulting state, including recovered tasks and a backdated Restore.
  -- Legacy tasks only have an entry timestamp. Do not infer their actual hours.
  IF op IN ('DONE','HISTORY_TASK','RESTORE','RECOVER_TASK','RECOVER_BD') THEN
   FOR entry IN SELECT value->'done' FROM jsonb_array_elements(b.tasks)
     WHERE NOT (value ? 'deleted') AND value->'done' ? 'workStart' LOOP
    period_no:=(entry->>'episode')::integer;
    IF period_no=jsonb_array_length(b.episodes) AND b.state IN ('OPEN','IN_PROGRESS') THEN
     lower_bound:=b.episode_start;
     upper_bound:=clock_timestamp();
    ELSE
     lower_bound:=(b.episodes->period_no->>'start')::timestamptz;
     upper_bound:=(b.episodes->period_no->>'end')::timestamptz;
    END IF;
    IF ((entry->>'workStart')::timestamptz>=lower_bound AND (entry->>'workEnd')::timestamptz<=upper_bound) IS NOT TRUE
    THEN RAISE EXCEPTION 'Work outside episode' USING ERRCODE='P6410'; END IF;
   END LOOP;
  END IF;
  IF op IN ('DONE','HISTORY_TASK','RECOVER_TASK','RECOVER_BD') THEN
   -- Serialize competing submissions on different assets for the same technician.
   -- The application uses single-statement READ COMMITTED transactions.
   IF current_setting('transaction_isolation')<>'read committed'
   THEN RAISE EXCEPTION 'Use read committed' USING ERRCODE='P6412'; END IF;
   FOR entry IN SELECT value FROM jsonb_array_elements(b.tasks) WITH ORDINALITY
     WHERE (op='RECOVER_BD' OR ordinality=idx+1)
       AND NOT (value ? 'deleted') AND value->'done' ? 'workStart'
     ORDER BY (value->>'person')::integer LOOP
    IF NOT pg_try_advisory_xact_lock(64102,(entry->>'person')::integer)
    THEN RAISE EXCEPTION 'Concurrent work log' USING ERRCODE='P6412'; END IF;
    work_start:=(entry->'done'->>'workStart')::timestamptz;
    work_end:=(entry->'done'->>'workEnd')::timestamptz;
    -- The prior version has no active copy of the newly logged or recovered task.
    -- For full BD recovery, its internal intervals were checked before deletion.
    IF EXISTS (
      SELECT FROM infrastructure.breakdowns other
      CROSS JOIN LATERAL jsonb_array_elements(other.tasks) AS t(task)
      WHERE other.deleted IS NULL AND NOT (task ? 'deleted')
        AND task->>'person'=entry->>'person' AND task->'done' ? 'workStart'
        AND (task->'done'->>'workStart')::timestamptz<work_end
        AND (task->'done'->>'workEnd')::timestamptz>work_start
    ) THEN RAISE EXCEPTION 'Technician already working' USING ERRCODE='P6411'; END IF;
   END LOOP;
  END IF;
`;
 const sql=writer.slice(0,start).replace("DECLARE","DECLARE\n period_no integer;\n work_start timestamptz;\n work_end timestamptz;\n lower_bound timestamptz;\n upper_bound timestamptz;")
   +log+writer.slice(end,update)+validate+writer.slice(update);
 const check=(name,pattern)=>"\nUNION ALL SELECT '"+name+"', EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown' AND "+pattern+")";
 const pre=previous+check("29 before timed work","prosrc NOT LIKE '%HISTORY_TASK%'");
 const after=previous+check("29 actual work intervals","prosrc LIKE '%workStart%' AND prosrc LIKE '%workEnd%'")
   +check("30 historical episodes","prosrc LIKE '%HISTORY_TASK%' AND prosrc LIKE '%P6410%'")
   +check("31 overlap guard","prosrc LIKE '%pg_try_advisory_xact_lock%' AND prosrc LIKE '%P6411%'");
 output('071_breakdown_time.up.sql',bundle(false,{title:'Validate actual Utilities restoration intervals',rotated:true,pre,sql,after}));
 output('072_breakdown_time.verify.sql',`-- Read only. Expect 36 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('071_breakdown_time.down.sql',bundle(false,{title:'Remove time validation only before first use',rotated:true,pre:after,after:pre,sql:`
LOCK TABLE infrastructure.breakdowns IN SHARE ROW EXCLUSIVE MODE;
DO $empty$ BEGIN
 IF EXISTS (SELECT FROM infrastructure.breakdowns WHERE jsonb_path_exists(tasks,'$[*].done.workStart'))
 THEN RAISE EXCEPTION 'Timed work exists. Keep time validation installed.'; END IF;
END $empty$;
${writer}`}));
 require('./frequency.cjs')({bundle,output,previous:after});
};
