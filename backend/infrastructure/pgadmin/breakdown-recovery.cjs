// Extend the frozen 067 routines without rewriting an installed migration.
module.exports=({bundle,output,previous,base})=>{
 const section=(start,end)=>{
   const i=base.indexOf(start),j=base.indexOf(end,i);
   if(i<0||j<0)throw Error("Missing 067 section: "+start);
   return base.slice(i,j).trim().replace("CREATE ","CREATE OR REPLACE ");
 };
 const view=section("CREATE VIEW","CREATE FUNCTION");
 const guard=section("CREATE FUNCTION infrastructure.guard_breakdown","CREATE TRIGGER");
 const save=section("CREATE FUNCTION infrastructure.save_breakdown","REVOKE ALL");
 const transitions=`
  IF op IN ('DELETE_BD','RECOVER_BD','DELETE_TASK','RECOVER_TASK') THEN
   IF (p->>'confirm') IS DISTINCT FROM 'U-BD-'||lpad(b.number::text,greatest(4,length(b.number::text)),'0')
     OR coalesce(length(trim(p->>'note')),0) NOT BETWEEN 1 AND 1000
   THEN RAISE EXCEPTION 'Invalid confirmation or reason' USING ERRCODE='22023'; END IF;
  END IF;
  IF b.deleted IS NOT NULL AND op IS DISTINCT FROM 'RECOVER_BD' THEN
   RAISE EXCEPTION 'Deleted breakdown' USING ERRCODE='P6402';
  END IF;
  IF op='DELETE_BD' THEN
   b.deleted:=details;
  ELSIF op='RECOVER_BD' AND b.deleted IS NOT NULL THEN
   b.deleted:=NULL;
  ELSIF op IN ('DELETE_TASK','RECOVER_TASK') AND idx>=0 AND idx<jsonb_array_length(b.tasks) THEN
   -- Keep array positions stable for past audit records and stale-screen checks.
   IF op='DELETE_TASK' AND NOT (b.tasks->idx ? 'deleted') THEN
    b.tasks:=jsonb_set(b.tasks,ARRAY[idx::text,'deleted'],details);
   ELSIF op='RECOVER_TASK' AND b.tasks->idx ? 'deleted' THEN
    IF NOT (b.tasks->idx ? 'done') AND b.state NOT IN ('OPEN','IN_PROGRESS')
    THEN RAISE EXCEPTION 'Reopen first' USING ERRCODE='P6403'; END IF;
    b.tasks:=b.tasks #- ARRAY[idx::text,'deleted'];
   ELSE RAISE EXCEPTION 'Invalid task state' USING ERRCODE='P6402';
   END IF;
  ELSIF op='START'`;
 let writer=save;
 for(const [from,to] of [
   ["  IF op='START'",transitions],
   ["AND NOT (b.tasks->idx ? 'done') AND","AND NOT (b.tasks->idx ?| ARRAY['done','deleted']) AND"],
   ["WHERE NOT (value ? 'done')","WHERE NOT (value ?| ARRAY['done','deleted'])"],
   ["SET state=b.state","SET deleted=b.deleted,state=b.state"],
   ["'op',op,'before'","'op',op,'index',idx,'reason',p->>'note','before'"]
 ]){
   if(!writer.includes(from))throw Error("Missing transition anchor: "+from);
   writer=writer.replace(from,to);
 }
 const sql=`
ALTER TABLE infrastructure.breakdowns ADD COLUMN deleted jsonb;
${view}
${guard.replace("AND b.state<>","AND b.deleted IS NULL AND b.state<>")}
${writer}`;
 const after=previous+`
UNION ALL SELECT '26 breakdown deletion markers', (SELECT count(*)=2 FROM pg_attribute
 WHERE attrelid IN (SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname IN ('breakdowns','utility_breakdowns'))
 AND attname='deleted' AND atttypid='jsonb'::regtype AND NOT attisdropped)
UNION ALL SELECT '27 recovery operations', EXISTS (SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown'
 AND prosrc LIKE '%DELETE_BD%' AND prosrc LIKE '%RECOVER_BD%' AND prosrc LIKE '%DELETE_TASK%' AND prosrc LIKE '%RECOVER_TASK%')
UNION ALL SELECT '28 deleted breakdown archive guard', EXISTS (SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='guard_breakdown' AND prosrc LIKE '%b.deleted IS NULL%')`;
 require('./breakdown-time.cjs')({bundle,output,previous:after,writer});
 output('069_breakdown_recovery.up.sql',bundle(false,{title:'Enable reversible Utilities breakdown and task deletion',rotated:true,pre:previous,sql,after}));
 output('070_breakdown_recovery.verify.sql',`-- Read only. Expect 33 OK.
SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
${after}
) AS results ORDER BY check_name;`);
 output('069_breakdown_recovery.down.sql',bundle(false,{title:'Remove recovery only when nothing is deleted',rotated:true,pre:after,after:previous,sql:`
LOCK TABLE infrastructure.breakdowns IN ACCESS EXCLUSIVE MODE;
DO $empty$ BEGIN
 IF EXISTS (SELECT FROM infrastructure.breakdowns WHERE deleted IS NOT NULL OR jsonb_path_exists(tasks,'$[*].deleted'))
 THEN RAISE EXCEPTION 'Recover all deleted records before downgrade.'; END IF;
END $empty$;
DROP VIEW infrastructure.utility_breakdowns RESTRICT;
ALTER TABLE infrastructure.breakdowns DROP COLUMN deleted RESTRICT;
${view}
REVOKE ALL ON infrastructure.utility_breakdowns FROM PUBLIC;
GRANT SELECT ON infrastructure.utility_breakdowns TO astir_utilities_reader,astir_infra_inspector;
${guard}
${save}`}));
};
