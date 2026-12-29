-- PROD NEW. 48 OK.
 SELECT check_name,CASE WHEN passed THEN 'OK' ELSE 'REVIEW' END AS flag FROM (
 SELECT * FROM (
WITH wanted(role_name) AS (VALUES ('astir_infra_owner'),('astir_infra_app')),
checks AS (
  SELECT w.role_name, r.oid IS NOT NULL AS present,
    pg_catalog.shobj_description(r.oid,'pg_authid') =
      pg_catalog.format('ASTIR dormant roles v1 db=%s creator=%s role=%s',
        (SELECT oid FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()),
        CURRENT_USER::regrole::oid,r.oid) AS identity_ok,
    r.rolcanlogin AS login_enabled,
    (r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR r.rolbypassrls OR r.rolconnlimit<>-1 OR r.rolvaliduntil IS NOT NULL
      OR EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid)) AS elevated_or_changed,
    (NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid OR grantor=r.oid)
      AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=r.oid)=1
      AND EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE roleid=r.oid
        AND member=CURRENT_USER::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    ) AS admin_only,
    (pg_catalog.has_database_privilege(r.oid,current_database(),'CREATE')
      OR pg_catalog.has_schema_privilege(r.oid,'public','CREATE')) AS can_create,
    (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
        pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR pg_catalog.has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')
      ELSE false END) AS public_objects,
    (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND p.prosecdef AND pg_catalog.has_function_privilege(r.oid,p.oid,'EXECUTE')) AS definer_routines
  FROM wanted w LEFT JOIN pg_catalog.pg_roles r ON r.rolname=w.role_name
)
SELECT role_name AS check_name, coalesce(present AND identity_ok AND NOT login_enabled
    AND NOT elevated_or_changed AND admin_only AND NOT can_create
    AND public_objects=0 AND definer_routines=0,false) AS passed
FROM checks
) AS role_results
UNION ALL SELECT * FROM (
WITH ns AS (
  SELECT n.oid, n.nspowner, n.nspacl FROM pg_catalog.pg_namespace n WHERE n.nspname='infrastructure'
), objects AS (
  SELECT c.* FROM pg_catalog.pg_class c JOIN ns ON c.relnamespace=ns.oid
), routines AS (
  SELECT p.* FROM pg_catalog.pg_proc p JOIN ns ON p.pronamespace=ns.oid
), owners AS (
  SELECT (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='astir_infra_owner') AS owner_id,
         (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='astir_infra_app') AS app_id
), checks(check_name,passed) AS (VALUES
 ('01 schema and marker', EXISTS (
    SELECT FROM ns, owners WHERE nspowner=owner_id
      AND pg_catalog.obj_description(ns.oid,'pg_namespace')='ASTIR CMMS registry 001')),
 ('02 twelve registry tables', (SELECT array_agg(relname::text ORDER BY relname::text COLLATE "C")
    FROM objects WHERE relkind='r')=ARRAY['asset_profiles','assets','audit_events','breakdowns','categories','locations','planned_tasks','preventive_plans','preventive_visits','production_asset_links','system_locations','systems']),
 ('03 seven sequences', (SELECT array_agg(relname::text ORDER BY relname::text COLLATE "C")
    FROM objects WHERE relkind='S')=ARRAY['area_no','breakdowns_number_seq','location_no','machine_no','planned_tasks_wo_seq','preventive_plans_number_seq','system_no']),
 ('04 fourteen functions', (SELECT array_agg(proname::text ORDER BY proname::text COLLATE "C")
    FROM routines)=ARRAY['apply_utility_mapping','guard_breakdown','guard_planned_archive','guard_preventive','log_change','manage_utility_record','name_key','prepare_record','reject_change','save_breakdown','save_planned','save_preventive','save_utility_profile','save_utility_system']),
 ('05 object ownership', EXISTS (SELECT FROM ns)
    AND NOT EXISTS (SELECT FROM objects,owners WHERE relowner IS DISTINCT FROM owner_id)
    AND NOT EXISTS (SELECT FROM routines,owners WHERE proowner IS DISTINCT FROM owner_id)),
 ('06 eighteen enabled triggers', (SELECT count(*) FROM pg_catalog.pg_trigger t
    JOIN objects o ON o.oid=t.tgrelid WHERE NOT t.tgisinternal AND t.tgenabled='O')=18),
 ('07 foreign keys stay inside', EXISTS (SELECT FROM ns) AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_constraint k WHERE k.contype='f'
    AND ((k.conrelid IN (SELECT oid FROM objects)) <> (k.confrelid IN (SELECT oid FROM objects))))),
 ('08 only intended registry grants', EXISTS (SELECT FROM ns)
    AND NOT EXISTS (SELECT FROM ns, LATERAL pg_catalog.aclexplode(coalesce(nspacl,pg_catalog.acldefault('n',nspowner))) g WHERE g.grantee<>nspowner AND NOT
      (g.grantee IN ('astir_utilities_reader'::regrole,'astir_infra_inspector'::regrole,'astir_utilities_writer'::regrole) AND g.privilege_type='USAGE' AND NOT g.is_grantable))
    AND NOT EXISTS (SELECT FROM objects o, LATERAL pg_catalog.aclexplode(o.relacl) g WHERE g.grantee<>o.relowner AND NOT
      (o.relname IN ('production_asset_links','breakdowns','preventive_plans','preventive_visits','planned_tasks','asset_profiles','assets','audit_events','categories','locations','systems','system_locations','utility_systems','utility_assets','utility_locations','utility_mapping','utility_icons','utility_inventory','utility_profiles','utility_planned','utility_preventive','utility_visits','utility_breakdowns') AND g.grantee='astir_infra_inspector'::regrole
        AND g.privilege_type='SELECT' AND NOT g.is_grantable) AND NOT
      (o.relkind='v' AND o.relname IN ('utility_systems','utility_assets','utility_locations','utility_mapping','utility_icons','utility_inventory','utility_profiles','utility_planned','utility_preventive','utility_visits','utility_breakdowns','utility_history_links') AND g.grantee='astir_utilities_reader'::regrole
        AND g.privilege_type='SELECT' AND NOT g.is_grantable))
    AND NOT EXISTS (SELECT FROM routines p, LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) g WHERE g.grantee<>p.proowner AND NOT
      (p.proname IN ('save_utility_system','apply_utility_mapping','manage_utility_record','save_utility_profile','save_planned','save_preventive','save_breakdown') AND g.grantee='astir_utilities_writer'::regrole
       AND g.privilege_type='EXECUTE' AND NOT g.is_grantable))),
 ('09 app has no schema access', EXISTS (SELECT FROM ns, owners WHERE app_id IS NOT NULL
    AND NOT pg_catalog.has_schema_privilege(app_id,ns.oid,'USAGE,CREATE'))),
 ('10 creator cannot assume or inherit owner', EXISTS (SELECT FROM owners WHERE owner_id IS NOT NULL
    AND NOT pg_catalog.pg_has_role(session_user,owner_id,'SET,USAGE')))
)
SELECT check_name, coalesce(passed,false) AS passed FROM checks
) AS registry_results
UNION ALL SELECT * FROM (
WITH wanted(role_name) AS (VALUES ('astir_utilities_reader')),
checks AS (
  SELECT w.role_name, r.oid IS NOT NULL AS present,
    pg_catalog.shobj_description(r.oid,'pg_authid') =
      pg_catalog.format('ASTIR reader v1 db=%s creator=%s role=%s',
        (SELECT oid FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()),
        CURRENT_USER::regrole::oid,r.oid) AS identity_ok,
    r.rolcanlogin AS login_enabled,
    (r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR r.rolbypassrls OR r.rolconnlimit<>2 OR r.rolvaliduntil IS NOT NULL
      OR EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid)) AS elevated_or_changed,
    (NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid OR grantor=r.oid)
      AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=r.oid)=1
      AND EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE roleid=r.oid
        AND member=CURRENT_USER::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    ) AS admin_only,
    (pg_catalog.has_database_privilege(r.oid,current_database(),'CREATE')
      OR pg_catalog.has_schema_privilege(r.oid,'public','CREATE')) AS can_create,
    (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
        pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR pg_catalog.has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')
      ELSE false END) AS public_objects,
    (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND p.prosecdef AND pg_catalog.has_function_privilege(r.oid,p.oid,'EXECUTE')) AS definer_routines
  FROM wanted w LEFT JOIN pg_catalog.pg_roles r ON r.rolname=w.role_name
)

SELECT role_name, coalesce(present AND identity_ok AND NOT elevated_or_changed AND admin_only
  AND NOT can_create AND public_objects=0 AND definer_routines=0
  AND has_schema_privilege('astir_utilities_reader'::regrole,'infrastructure','USAGE')
  AND has_table_privilege('astir_utilities_reader'::regrole,(SELECT oid FROM pg_catalog.pg_class WHERE
      relnamespace='infrastructure'::regnamespace AND relname='utility_systems' AND relkind='v'),'SELECT')
  AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
    AND c.relkind IN ('r','p','v','m','f') AND c.relname NOT IN ('utility_systems','utility_assets','utility_locations','utility_mapping','utility_icons','utility_inventory','utility_profiles','utility_planned','utility_preventive','utility_visits','utility_breakdowns','utility_history_links')
    AND has_any_column_privilege('astir_utilities_reader'::regrole,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
  ),false) FROM checks
) AS reader_result
UNION ALL SELECT '11 Utilities inventory view', EXISTS (
  SELECT FROM pg_catalog.pg_class v WHERE v.relnamespace='infrastructure'::regnamespace
    AND v.relname='utility_assets' AND v.relkind='v'
    AND v.relowner='astir_infra_owner'::regrole AND 'security_barrier=true'=ANY(v.reloptions)
    AND obj_description(v.oid,'pg_class')='ASTIR Utilities inventory 051'
    AND has_table_privilege('astir_utilities_reader',v.oid,'SELECT')
    AND NOT has_any_column_privilege('astir_utilities_reader',v.oid,'INSERT,UPDATE,REFERENCES')
    AND NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=v.oid AND a.attacl IS NOT NULL)
)
UNION ALL SELECT * FROM (
WITH wanted(role_name) AS (VALUES ('astir_infra_inspector')),
checks AS (
  SELECT w.role_name, r.oid IS NOT NULL AS present,
    pg_catalog.shobj_description(r.oid,'pg_authid') =
      pg_catalog.format('ASTIR inspector v1 db=%s creator=%s role=%s',
        (SELECT oid FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()),
        CURRENT_USER::regrole::oid,r.oid) AS identity_ok,
    r.rolcanlogin AS login_enabled,
    (r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR r.rolbypassrls OR r.rolconnlimit<>4 OR r.rolvaliduntil IS NOT NULL
      OR (SELECT count(*) FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid)<>1
      OR NOT EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid
        AND setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database())
        AND setconfig=ARRAY['search_path=pg_catalog, infrastructure'])) AS elevated_or_changed,
    (NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid OR grantor=r.oid)
      AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=r.oid)=1
      AND EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE roleid=r.oid
        AND member=CURRENT_USER::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    ) AS admin_only,
    (pg_catalog.has_database_privilege(r.oid,current_database(),'CREATE')
      OR pg_catalog.has_schema_privilege(r.oid,'public','CREATE')) AS can_create,
    (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
        pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR pg_catalog.has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')
      ELSE false END) AS public_objects,
    (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND p.prosecdef AND pg_catalog.has_function_privilege(r.oid,p.oid,'EXECUTE')) AS definer_routines
  FROM wanted w LEFT JOIN pg_catalog.pg_roles r ON r.rolname=w.role_name
)


SELECT role_name, coalesce(present AND identity_ok AND admin_only AND NOT elevated_or_changed
  AND NOT can_create AND public_objects=0 AND definer_routines=0
  AND has_database_privilege('astir_infra_inspector',current_database(),'CONNECT')
  AND has_schema_privilege('astir_infra_inspector','infrastructure','USAGE')
  AND NOT has_schema_privilege('astir_infra_inspector','infrastructure','CREATE')
  AND NOT has_schema_privilege('astircmms_user','infrastructure','USAGE,CREATE')
  AND NOT has_schema_privilege('astir_cmms_prod','infrastructure','USAGE,CREATE')
  AND (SELECT count(*) FROM pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
    AND c.relname IN ('production_asset_links','breakdowns','preventive_plans','preventive_visits','planned_tasks','asset_profiles','assets','audit_events','categories','locations','systems','system_locations','utility_systems','utility_assets','utility_locations','utility_mapping','utility_icons','utility_inventory','utility_profiles','utility_planned','utility_preventive','utility_visits','utility_breakdowns') AND c.relkind IN ('r','v')
    AND has_table_privilege('astir_infra_inspector',c.oid,'SELECT'))=23
  AND NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
    AND CASE WHEN c.relkind IN ('r','v','m','p','f') THEN
      has_table_privilege('astir_infra_inspector',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_any_column_privilege('astir_infra_inspector',c.oid,'INSERT,UPDATE,REFERENCES')
      OR (c.relname NOT IN ('production_asset_links','breakdowns','preventive_plans','preventive_visits','planned_tasks','asset_profiles','assets','audit_events','categories','locations','systems','system_locations','utility_systems','utility_assets','utility_locations','utility_mapping','utility_icons','utility_inventory','utility_profiles','utility_planned','utility_preventive','utility_visits','utility_breakdowns') AND has_any_column_privilege('astir_infra_inspector',c.oid,'SELECT'))
    WHEN c.relkind='S' THEN has_sequence_privilege('astir_infra_inspector',c.oid,'SELECT,USAGE,UPDATE')
    ELSE false END)
  AND NOT EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='infrastructure'::regnamespace
    AND p.prosecdef AND has_function_privilege('astir_infra_inspector',p.oid,'EXECUTE')),false)
FROM checks
) AS inspector_result
UNION ALL SELECT * FROM (
WITH wanted(role_name) AS (VALUES ('astir_utilities_writer')),
checks AS (
  SELECT w.role_name, r.oid IS NOT NULL AS present,
    pg_catalog.shobj_description(r.oid,'pg_authid') =
      pg_catalog.format('ASTIR writer v1 db=%s creator=%s role=%s',
        (SELECT oid FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()),
        CURRENT_USER::regrole::oid,r.oid) AS identity_ok,
    r.rolcanlogin AS login_enabled,
    (r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR r.rolbypassrls OR r.rolconnlimit<>2 OR r.rolvaliduntil IS NOT NULL
      OR EXISTS (SELECT FROM pg_catalog.pg_db_role_setting WHERE setrole=r.oid)) AS elevated_or_changed,
    (NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid OR grantor=r.oid)
      AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=r.oid)=1
      AND EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE roleid=r.oid
        AND member=CURRENT_USER::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    ) AS admin_only,
    (pg_catalog.has_database_privilege(r.oid,current_database(),'CREATE')
      OR pg_catalog.has_schema_privilege(r.oid,'public','CREATE')) AS can_create,
    (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
        pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR pg_catalog.has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')
      ELSE false END) AS public_objects,
    (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND p.prosecdef AND pg_catalog.has_function_privilege(r.oid,p.oid,'EXECUTE')) AS definer_routines
  FROM wanted w LEFT JOIN pg_catalog.pg_roles r ON r.rolname=w.role_name
)


SELECT role_name, coalesce(present AND identity_ok AND admin_only AND NOT elevated_or_changed
 AND NOT can_create AND public_objects=0 AND definer_routines=0
 AND has_database_privilege('astir_utilities_writer',current_database(),'CONNECT')
 AND has_schema_privilege('astir_utilities_writer','infrastructure','USAGE')
 AND NOT has_schema_privilege('astir_utilities_writer','infrastructure','CREATE')
 AND EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='infrastructure'::regnamespace
    AND p.proname='save_utility_system' AND p.proargtypes='25 25 25 25 25 25'::oidvector
    AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    AND has_function_privilege('astir_utilities_writer',p.oid,'EXECUTE'))
 AND NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='infrastructure'::regnamespace
   AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
     has_table_privilege('astir_utilities_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
     OR has_any_column_privilege('astir_utilities_writer',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
   WHEN c.relkind='S' THEN has_sequence_privilege('astir_utilities_writer',c.oid,'USAGE,SELECT,UPDATE')
   ELSE false END),false) FROM checks
) AS writer_result
UNION ALL SELECT '12 approved pairs and audit', EXISTS (
 SELECT FROM pg_constraint k JOIN pg_class m ON m.oid=k.confrelid
 WHERE k.conname='assets_approved_pair' AND k.convalidated AND k.contype='f'
 AND m.relnamespace='infrastructure'::regnamespace AND m.relname='system_locations'
 AND k.conrelid=(SELECT oid FROM pg_class WHERE relnamespace=m.relnamespace AND relname='assets')
 AND (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=m.oid AND NOT t.tgisinternal
   AND t.tgname IN ('record_event','archive_only') AND t.tgenabled='O')=2)
UNION ALL SELECT '13 mapping views and writer', (
 SELECT count(*)=2 FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
   AND relkind='v' AND relname IN ('utility_mapping','utility_locations')
   AND 'security_barrier=true'=ANY(reloptions) AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
 AND EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
    AND proname='apply_utility_mapping' AND proargtypes='25 25 3802 25'::oidvector
    AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
    AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
UNION ALL SELECT '14 inventory views', (
 SELECT count(*)=2 FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
 AND relname IN ('utility_icons','utility_inventory') AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '15 inventory writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
 AND proname='manage_utility_record' AND proargtypes='25 25 3802 25'::oidvector
 AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
UNION ALL SELECT '16 profile reader', EXISTS (
 SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_profiles'
 AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '17 profile writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_utility_profile'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
UNION ALL SELECT '18 planned reader', EXISTS (
 SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_planned'
 AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '19 planned writer and archive protection', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_planned'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
 AND EXISTS (SELECT FROM pg_trigger WHERE tgrelid=(SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='assets')
 AND tgname='planned_archive' AND tgenabled='O')
UNION ALL SELECT '20 preventive views', (SELECT count(*)=2 FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
 AND relname IN ('utility_preventive','utility_visits') AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '21 preventive writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
UNION ALL SELECT '22 preventive visit guard', EXISTS (
 SELECT FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc f ON f.oid=t.tgfoid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname='assets'
 AND t.tgname='preventive_guard' AND t.tgenabled='O' AND f.proname='guard_preventive')
UNION ALL SELECT '23 breakdown view', EXISTS (SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace
 AND relname='utility_breakdowns' AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT'))
UNION ALL SELECT '24 breakdown writer', EXISTS (
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown'
 AND proargtypes='25 25 3802 25'::oidvector AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND has_function_privilege('astir_utilities_writer',oid,'EXECUTE')
 AND NOT has_function_privilege('astir_utilities_reader',oid,'EXECUTE'))
UNION ALL SELECT '25 breakdown guard', EXISTS (
 SELECT FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc f ON f.oid=t.tgfoid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname='assets'
 AND t.tgname='breakdown_guard' AND t.tgenabled='O' AND f.proname='guard_breakdown')
UNION ALL SELECT '26 breakdown deletion markers', (SELECT count(*)=2 FROM pg_attribute
 WHERE attrelid IN (SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname IN ('breakdowns','utility_breakdowns'))
 AND attname='deleted' AND atttypid='jsonb'::regtype AND NOT attisdropped)
UNION ALL SELECT '27 recovery operations', EXISTS (SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown'
 AND prosrc LIKE '%DELETE_BD%' AND prosrc LIKE '%RECOVER_BD%' AND prosrc LIKE '%DELETE_TASK%' AND prosrc LIKE '%RECOVER_TASK%')
UNION ALL SELECT '28 deleted breakdown archive guard', EXISTS (SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='guard_breakdown' AND prosrc LIKE '%b.deleted IS NULL%')
UNION ALL SELECT '29 actual work intervals', EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown' AND prosrc LIKE '%workStart%' AND prosrc LIKE '%workEnd%')
UNION ALL SELECT '30 historical episodes', EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown' AND prosrc LIKE '%HISTORY_TASK%' AND prosrc LIKE '%P6410%')
UNION ALL SELECT '31 overlap guard', EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_breakdown' AND prosrc LIKE '%pg_try_advisory_xact_lock%' AND prosrc LIKE '%P6411%')
UNION ALL SELECT '32 frequency columns', (SELECT count(*)=4 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname IN ('preventive_plans','preventive_visits','utility_preventive','utility_visits')
 AND a.attname='frequency_hours' AND a.atttypid='int'::regtype AND NOT a.attisdropped)
UNION ALL SELECT '33 recurrence guards', (SELECT count(*)=2 FROM pg_constraint JOIN pg_class c ON c.oid=conrelid
 WHERE c.relnamespace='infrastructure'::regnamespace AND (c.relname,conname) IN (('preventive_plans','preventive_one_frequency'),
 ('preventive_visits','preventive_visit_schedule')) AND convalidated)
UNION ALL SELECT '34 completion scheduling', EXISTS (SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace
 AND proname='save_preventive' AND prosrc LIKE '%prior.frequency_hours::numeric*7/120%' AND prosrc LIKE '%prior.months*prior.cycle%')
UNION ALL SELECT '35 staged identity constraints', (SELECT count(*)=3 FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
 WHERE c.relnamespace='infrastructure'::regnamespace AND c.relname='production_asset_links'
 AND k.contype IN ('p','f','u') AND k.convalidated)
UNION ALL SELECT '36 read-only history links', EXISTS (
 SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_history_links'
 AND relkind='v' AND 'security_barrier=true'=ANY(reloptions)
 AND has_table_privilege('astir_utilities_reader',oid,'SELECT')
 AND NOT has_table_privilege('astir_utilities_reader',oid,'INSERT,UPDATE,DELETE'))
UNION ALL SELECT '37 calendar PP from final execution', EXISTS(
 SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND prosrc LIKE '%completed_day+make_interval%' AND prosrc LIKE '%Duplicate PP cycle%')
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=(SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='preventive_visits')
   AND attname='completion_day' AND NOT attisdropped)
 AND EXISTS(SELECT FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='utility_preventive'
   AND pg_get_viewdef(oid) LIKE '%Europe/Athens%')
UNION ALL SELECT '38 preventive assignment and rollover',EXISTS(SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND prosrc LIKE '%ASSIGN%' AND prosrc LIKE '%Changed assignment%' AND prosrc LIKE '%next_template%')
UNION ALL SELECT '39 actual execution timestamps',2=(SELECT count(*) FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname IN ('save_planned','save_preventive')
 AND prosrc LIKE '%executedAt%' AND prosrc LIKE '%168 hours%')
UNION ALL SELECT '40 latest preventive reversal',EXISTS(SELECT FROM pg_proc
 WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive'
 AND prosrc LIKE '%REOPEN%' AND prosrc LIKE '%Successor changed%' AND prosrc LIKE '%recorded_at%')
UNION ALL SELECT '41 system package target',EXISTS(SELECT FROM pg_constraint WHERE conrelid=(SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace AND relname='preventive_plans') AND conname='preventive_target' AND convalidated)
UNION ALL SELECT '42 system package coverage',EXISTS(SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='save_preventive' AND prosrc LIKE '%Unapproved coverage%' AND prosrc LIKE '%DOCUMENT%')
UNION ALL SELECT '43 system package area guard',EXISTS(SELECT FROM pg_proc WHERE pronamespace='infrastructure'::regnamespace AND proname='guard_preventive' AND prosrc LIKE '%Area in system PP%')
 ) checks ORDER BY check_name;
