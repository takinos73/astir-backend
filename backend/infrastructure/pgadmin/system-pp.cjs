// Extend the installed execution writer. System packages never create a synthetic asset.
module.exports=({previous,bundle,output,preventive})=>{
 const read=f=>require("fs").readFileSync(__dirname+"/"+f,"utf8").replaceAll("\r","");
 const view=read("085_pp_completion.up.sql").match(/CREATE OR REPLACE VIEW infrastructure\.utility_preventive[\s\S]*?;/)[0];
 const guard=read("065_preventive.up.sql").match(/CREATE FUNCTION infrastructure\.guard_preventive[\s\S]*?END \$guard\$;/)[0].replace("CREATE FUNCTION","CREATE OR REPLACE FUNCTION");
 const protectedArea=guard.replace("BEGIN",`BEGIN
 IF OLD.kind='AREA' AND (NEW.archived_at IS DISTINCT FROM OLD.archived_at OR NEW.location_id<>OLD.location_id)
   AND EXISTS(SELECT FROM infrastructure.preventive_plans q WHERE q.system_id=OLD.system_id
     AND q.steps @> jsonb_build_array(jsonb_build_object('areas',jsonb_build_array(jsonb_build_object('code',OLD.code)))))
 THEN RAISE EXCEPTION 'Area in system PP' USING ERRCODE='P5401'; END IF;`);
 const systemView=view.slice(view.indexOf(" SELECT"),view.indexOf(" FROM infrastructure.assets"))
   .replace("a.code,a.xmin","s.code,s.xmin");
 const projection=view.slice(0,-1)+"\n UNION ALL\n"+systemView+`
 FROM infrastructure.systems s JOIN infrastructure.categories c ON c.id=s.category_id
 LEFT JOIN infrastructure.preventive_plans p ON p.system_id=s.id
 WHERE s.archived_at IS NULL AND c.archived_at IS NULL AND c.code='UTILITIES';`;
 const checkAreas=`IF sid IS NOT NULL THEN
    IF jsonb_typeof(step->'areas') IS DISTINCT FROM 'array' OR jsonb_array_length(step->'areas')<1
      OR coalesce(step->>'impact','') NOT IN ('normal','quality','safety')
    THEN RAISE EXCEPTION 'Missing coverage' USING ERRCODE='22023'; END IF;
    SELECT jsonb_agg(jsonb_build_object('code',x.code,'name',x.name,'location',x.location_name) ORDER BY x.code)
    INTO coverage FROM (
      SELECT a.code,a.name,l.name AS location_name FROM infrastructure.assets a
      JOIN infrastructure.locations l ON l.id=a.location_id AND l.archived_at IS NULL
      JOIN infrastructure.system_locations m ON m.active_system_id=sid AND m.active_location_id=l.id
      WHERE a.system_id=sid AND a.kind='AREA' AND a.archived_at IS NULL
       AND a.code IN (SELECT jsonb_array_elements_text(step->'areas'))
      ORDER BY a.code FOR SHARE OF a,l,m
    ) x;
    IF jsonb_array_length(coverage) IS DISTINCT FROM jsonb_array_length(step->'areas')
    THEN RAISE EXCEPTION 'Unapproved coverage' USING ERRCODE='P5301'; END IF;
    normalized:=normalized||jsonb_build_array(step||jsonb_build_object('areas',coverage));
   END IF;`;
 const writer=preventive.replace(" aid uuid;",` aid uuid;
 sid uuid;
 work_start time;
 elapsed_minutes integer:=0;
 coverage jsonb;
 normalized jsonb:='[]';`)
 .replace(" SELECT a.id,concat_ws",` IF item_code=target THEN
   SELECT s.id,concat_ws(' › ',s.code,s.name) INTO sid,label FROM infrastructure.systems s
    JOIN infrastructure.categories c ON c.id=s.category_id
    WHERE s.code=target AND s.xmin::text=p->>'revision' AND c.code='UTILITIES'
      AND c.archived_at IS NULL AND s.archived_at IS NULL FOR UPDATE OF s;
   IF NOT FOUND OR (op='CREATE' AND p->>'kind' IS DISTINCT FROM 'PP')
   THEN RAISE EXCEPTION 'Stale system' USING ERRCODE='P5201'; END IF;
 ELSE
 SELECT a.id,concat_ws`)
 .replace(" IF op='CREATE' THEN", " END IF;\n IF op='CREATE' THEN")
 .replace("OR step - 'title' - 'minutes'<>'{}'::jsonb",`OR (CASE WHEN sid IS NULL THEN step ELSE step-'areas'-'impact' END)-'title'-'minutes'<>'{}'::jsonb`)
 .replace("  END LOOP;",`   IF sid IS NOT NULL AND p ? 'startTime' THEN
     work_start:=(p->>'startTime')::time;
     IF work_start IS NULL OR extract(epoch FROM work_start)/60+elapsed_minutes+(step->>'minutes')::int>=1440
     THEN RAISE EXCEPTION 'Invalid same-day schedule' USING ERRCODE='22023'; END IF;
     step:=step||jsonb_build_object('start',to_char(work_start+make_interval(mins=>elapsed_minutes),'HH24:MI'));
     elapsed_minutes:=elapsed_minutes+(step->>'minutes')::int;
     step:=step||jsonb_build_object('end',to_char(work_start+make_interval(mins=>elapsed_minutes),'HH24:MI'));
   END IF;
   ${checkAreas}
  END LOOP;
  IF sid IS NOT NULL THEN checklist:=normalized; END IF;`)
 .replace("preventive_plans(id,asset_id,kind","preventive_plans(id,asset_id,system_id,kind")
 .replace("VALUES(pid,aid,p->>'kind'","VALUES(pid,aid,sid,p->>'kind'")
 .replace("WHERE id=pid AND asset_id=aid","WHERE id=pid AND (asset_id=aid OR system_id=sid)")
 .replace("  IF op='REOPEN' THEN",()=>`  IF op='DOCUMENT' AND sid IS NOT NULL THEN
   IF jsonb_typeof(p->'document') IS DISTINCT FROM 'object' OR checklist->0 ? 'document'
     OR (p->'document'->>'key') IS NULL OR p->'document'->>'key' !~ '^[a-f0-9-]{36}$'
   THEN RAISE EXCEPTION 'Invalid document' USING ERRCODE='22023'; END IF;
   checklist:=jsonb_set(checklist,'{0,document}',p->'document');
  ELSIF op='COVERAGE' AND sid IS NOT NULL THEN
   IF EXISTS(SELECT FROM jsonb_array_elements(checklist) x WHERE x ? 'log' OR x ? 'document')
     OR jsonb_array_length(p->'areas') IS DISTINCT FROM jsonb_array_length(checklist)
   THEN RAISE EXCEPTION 'Visit started' USING ERRCODE='P6301'; END IF;
   FOR step IN SELECT x||jsonb_build_object('areas',p->'areas'->((i-1)::int))
      FROM jsonb_array_elements(checklist) WITH ORDINALITY t(x,i) ORDER BY i LOOP
    ${checkAreas}
   END LOOP;
   checklist:=normalized;
  ELSIF op='REOPEN' THEN`)
 .replace("value-'log'-'next_template'","value-'log'-'document'-'next_template'");
 if(!writer.includes("VALUES(pid,aid,sid")||!writer.includes("system_id=sid) FOR UPDATE")||!writer.includes("Invalid document")||!projection.includes("s.code,s.xmin"))throw Error("System PP source drift");
 const after=previous+`
UNION ALL SELECT '41 system package target',EXISTS(SELECT FROM pg_constraint WHERE conrelid=(SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='preventive_plans') AND conname='preventive_target' AND convalidated)
UNION ALL SELECT '42 system package coverage',EXISTS(SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive' AND prosrc LIKE '%Unapproved coverage%' AND prosrc LIKE '%DOCUMENT%')
UNION ALL SELECT '43 system package area guard',EXISTS(SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='guard_preventive' AND prosrc LIKE '%Area in system PP%')`;
 const sql=`ALTER TABLE infrastructure.preventive_plans ALTER COLUMN asset_id DROP NOT NULL,
 ADD COLUMN system_id uuid REFERENCES infrastructure.systems(active_id) ON DELETE RESTRICT,
 ADD CONSTRAINT preventive_target CHECK (num_nonnulls(asset_id,system_id)=1 AND (system_id IS NULL OR kind='PP'));
 CREATE UNIQUE INDEX preventive_system_title ON infrastructure.preventive_plans(system_id,infrastructure.name_key(title)) WHERE system_id IS NOT NULL;
 ${projection}
 ${protectedArea}
 ${writer}`;
 output("107_system_pp.up.sql",bundle(false,{rotated:true,pre:previous,after,title:"System PP coverage and visit document",sql}));
 output("107_system_pp.down.sql",bundle(false,{rotated:true,pre:after,after:previous,title:"Remove unused system PP support",sql:`
 LOCK TABLE infrastructure.preventive_plans IN ACCESS EXCLUSIVE MODE;
 DO $empty$ BEGIN IF EXISTS(SELECT FROM infrastructure.preventive_plans WHERE system_id IS NOT NULL)
 THEN RAISE EXCEPTION 'System packages in use'; END IF; END $empty$;
 ${view}
 ${guard}
 ${preventive}
 ALTER TABLE infrastructure.preventive_plans DROP COLUMN system_id,ALTER COLUMN asset_id SET NOT NULL;`}));
 output("108_system_pp.verify.sql",`-- PROD NEW. 48 OK.
 SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
 ${after}
 ) checks ORDER BY check_name;`);
};
