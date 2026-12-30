// Unified Tasks: compact projections only. Existing detail endpoints own every write.
// Page indices follow the ordering of each profile tab. The UI also verifies the ID.
// An omitted range preserves the existing all-dates API. Bounds are UTC instants
// calculated from local calendar midnights, including days with a DST change.
export function historyBounds({since,until}){
  if(since===undefined&&until===undefined)return [];
  const valid=s=>typeof s==="string"&&s.length===24&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
  return valid(since)&&valid(until)&&since<until?[since,until]:null;
}

// Technician lists include the team. The independent Done check stays assigned-only.
export function workspaceSQL(history,bounded=false,assignedOnly=false,systems=false,teamList=false){
  const who=bounded?"$3":"$1";
  const steps=assignedOnly||teamList;
  const pmActions=history&&!steps;
  const plannedOwner="assignee="+who+"::int";
  const stepOwner="step->>'assignee'="+who+"::int::text";
  const repairOwner="task ? 'assigned_by' AND task->>'person'="+who+"::int::text";
  const versionFor=owner=>teamList?"CASE WHEN "+owner+" THEN version END":"version";
  const pm=history?"utility_visits":"utility_preventive";
  return `
    WITH planned AS (
      SELECT p.*, (row_number() OVER (PARTITION BY system_code,code ORDER BY finished_at DESC,due,wo)-1)/20 AS page
      FROM infrastructure.utility_planned p
      WHERE p.id IS NOT NULL AND (p.finished_at IS NOT NULL)=${history}
      ${assignedOnly?"AND p."+plannedOwner:""}
    ), preventive AS (
      SELECT p.*, (row_number() OVER (PARTITION BY system_code,code${history?"":",kind"}
        ORDER BY ${history?"closed_at DESC,":""}due,number,cycle)-1)/10 AS page
      FROM infrastructure.${pm} p WHERE id IS NOT NULL
    ), faults AS (
      SELECT b.*, (row_number() OVER (PARTITION BY system_code,code,(state='CLOSED') ORDER BY number DESC)-1)/10 AS page
      FROM infrastructure.utility_breakdowns b WHERE id IS NOT NULL AND deleted IS NULL
    ), jobs AS (
      SELECT system_code,code,id,'Planned' AS kind,wo AS number,title,
        ${history?"array_remove(ARRAY[performed_name],NULL),actual,finished_at":"array_remove(ARRAY[assigned_name],NULL),minutes,NULL::timestamptz"},
        due::date,NULL::timestamptz,page,NULL::int,NULL::int,NULL::int,NULL::int,false,
        ${versionFor(plannedOwner)},${history?"comment":"notes"}
      FROM planned
      UNION ALL
      SELECT system_code,code,id,kind,number,${history||steps?"CASE WHEN kind='PP' THEN title||' / '||(step->>'title') ELSE title END":"title"},
        ${history?"ARRAY[step->'log'->>'name'],(step->'log'->>'minutes')::int,(step->'log'->>'at')::timestamptz":
          steps?"ARRAY[step->>'assigned_name'],(step->>'minutes')::int,NULL":"logs.people,logs.remaining,NULL"},
        due,NULL,page,cycle,${steps?Number(history):history?"jsonb_array_length(steps)":"logs.completed"},
        ${steps?"1":"jsonb_array_length(steps)"},${history||steps?"(ord-1)::int":"NULL"},false,
        ${steps&&!history?versionFor(stepOwner):"NULL"},
        ${steps?`concat_ws(' · ',(SELECT string_agg(x->>'name',', ') FROM jsonb_array_elements(step->'areas') x),step->>'section',step->>'unit',upper(nullif(step->>'impact','normal')),
           CASE WHEN step->>'start' IS NOT NULL THEN left(step->>'start',5)||' – '||left(step->>'end',5) END)`:pmActions?"CASE WHEN kind='PM' THEN step->'log'->>'note' END":"NULL"}
      FROM preventive
      ${history||steps?`CROSS JOIN LATERAL jsonb_array_elements(steps) WITH ORDINALITY AS t(step,ord)
        WHERE ${assignedOnly?stepOwner:"true"} ${history?"":"AND NOT (step ? 'log')"}`:`CROSS JOIN LATERAL (
        SELECT coalesce(sum((value->>'minutes')::int) FILTER(WHERE NOT (value ? 'log')),0)::int AS remaining,
          array_agg(DISTINCT value->>'assigned_name') FILTER(WHERE value ? 'assigned_name' AND NOT (value ? 'log')) AS people,
          count(*) FILTER(WHERE value ? 'log')::int AS completed
        FROM jsonb_array_elements(steps)
      ) logs`}
      UNION ALL
      SELECT system_code,code,id,'BD',number,task->>'title',ARRAY[task->>'name'],
        (task->'done'->>'minutes')::int,coalesce(task->'done'->>'workEnd',task->'done'->>'at')::timestamptz,
        NULL,episode_start,page,NULL,NULL,NULL,(ord-1)::int,state='CLOSED',
        CASE WHEN state='IN_PROGRESS' THEN ${versionFor(repairOwner)} END,task->'done'->>'note'
      FROM faults CROSS JOIN LATERAL jsonb_array_elements(tasks) WITH ORDINALITY AS t(task,ord)
      WHERE NOT (task ? 'deleted') AND (task ? 'done')=${history}
      ${assignedOnly?"AND "+repairOwner:""}
    )
    SELECT i.system_code,s.name AS system,i.code,i.name,i.kind AS target_kind,i.bounds,i.revision,i.location_name,i.serial_number,i.area_name,
      j.id,j.kind,j.number,j.title,j.people,j.minutes,j.finished,j.due::text,j.started,j.page::int,j.cycle,
      j.completed,j.total,j.task_index,j.closed${steps?",j.version,j.instructions":""}
      ${pmActions?`,CASE WHEN j.kind='PM' THEN j.instructions END AS execution_note,
        CASE WHEN successor.id IS NOT NULL AND NOT EXISTS (
          SELECT FROM jsonb_array_elements(successor.steps) x WHERE x ? 'log'
        ) AND EXISTS(SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
          AND proname='save_preventive' AND prosrc LIKE '%REOPEN%')
        THEN successor.version END AS reopen_version`:""}
    FROM jobs AS j(system_code,code,id,kind,number,title,people,minutes,finished,due,started,page,cycle,completed,total,task_index,closed,version,instructions)
    ${pmActions?`LEFT JOIN infrastructure.utility_preventive successor ON j.kind='PM'
      AND successor.id=j.id AND successor.cycle=j.cycle+1 AND successor.code=j.code
      AND successor.system_code=j.system_code`:""}
    JOIN ${systems?`(
      SELECT system_code,code,name,kind,bounds,revision,location_name,serial_number,area_name,archived_at
        FROM infrastructure.utility_inventory
      UNION ALL
      SELECT code,code,name,'SYSTEM',NULL,revision,'System PP',NULL,NULL,NULL
        FROM infrastructure.utility_icons
    )`:"infrastructure.utility_inventory"} i ON i.system_code=j.system_code AND i.code=j.code
    JOIN infrastructure.utility_systems s ON s.code=i.system_code
    WHERE current_user='astir_utilities_reader' AND session_user=current_user AND i.archived_at IS NULL
    ${history&&bounded?"AND j.finished >= $1::timestamptz AND j.finished < $2::timestamptz":""}
    ORDER BY j.finished DESC,j.due NULLS FIRST,j.number DESC,j.task_index`;
}

// The writer locks the asset and checks the same revision and order version,
// including any reassignment between this check and the write.
export const assignedDoneQuery=systems=>`
 SELECT 1 FROM (${workspaceSQL(false,false,true,systems)}) mine
 WHERE system_code=$2 AND code=$3 AND (CASE WHEN kind IN ('PP','PM') THEN 'Preventive' ELSE kind END)=$4 AND id=$5::uuid
   AND revision=$6 AND version=$7 AND task_index IS NOT DISTINCT FROM $8::int`;

// Derive the technician KPI from precisely the same subset as All dates.
export const assignedDoneSQL=assignedDoneQuery(false);
export const assignedCountQuery=systems=>`SELECT count(*)::int AS completed FROM (${workspaceSQL(true,false,true,systems)}) assigned`;

export const assignedCountSQL=assignedCountQuery(false);
export const workspaceCountQuery=systems=>`
 SELECT (
   (SELECT count(finished_at) FROM infrastructure.utility_planned)
   + (SELECT coalesce(sum(jsonb_array_length(steps)),0) FROM infrastructure.utility_visits ${systems?"":"WHERE code<>system_code"})
   + (SELECT count(*) FROM infrastructure.utility_breakdowns b
      CROSS JOIN LATERAL jsonb_array_elements(b.tasks) AS t(task)
      WHERE b.deleted IS NULL AND task ? 'done' AND NOT (task ? 'deleted'))
 )::int AS completed WHERE current_user='astir_utilities_reader' AND session_user=current_user`;
export const workspaceCountSQL=workspaceCountQuery(false);
