-- One-time cleanup in ASTIR CMMS - PROD NEW. Run the entire DO with Auto-commit ON.
-- Only the original, untouched three-step test package. Keep audit and numbering.
DO $cleanup$
DECLARE
  target_id uuid;
  removed jsonb;
BEGIN
  PERFORM pg_catalog.set_config('search_path','pg_catalog',true);
  PERFORM set_config('lock_timeout','3s',true);
  IF current_database()<>'astircmms' OR session_user<>'astir_cmms_prod'
     OR current_user<>'astircmms_user'
     OR pg_has_role(session_user,'astir_infra_owner','SET,USAGE')
     OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='infrastructure'
       AND nspowner='astir_infra_owner'::regrole AND obj_description(oid,'pg_namespace')='ASTIR CMMS registry 001')
  THEN RAISE EXCEPTION 'Unexpected database, role or schema. Stop.'; END IF;

  GRANT astir_infra_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  SET LOCAL ROLE astir_infra_owner;
  SELECT p.id INTO STRICT target_id
  FROM infrastructure.preventive_plans p
  JOIN infrastructure.systems s ON s.id=p.system_id
  JOIN infrastructure.categories c ON c.id=s.category_id
  WHERE c.code='UTILITIES' AND s.code='U-SYS-004'
    AND c.archived_at IS NULL AND s.archived_at IS NULL
    AND p.kind='PP' AND p.number=27 AND p.asset_id IS NULL
    AND p.title='Δοκιμαστικό πακέτο για Φυσικό αέριο'
    AND p.first_due=DATE '2026-12-29' AND p.due=p.first_due
    AND p.months=3 AND p.frequency_hours IS NULL AND p.cycle=1 AND p.version=1
    AND jsonb_array_length(p.steps)=3
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(p.steps) x
      WHERE x ?| ARRAY['log','document','assignee','assigned_name']
         OR x->'minutes' IS DISTINCT FROM '15'::jsonb
         OR lower(x->>'title') NOT LIKE '%τεστ%')
  FOR UPDATE OF p;

  DELETE FROM infrastructure.preventive_plans p
  WHERE p.id=target_id
    AND NOT EXISTS (SELECT FROM infrastructure.preventive_visits WHERE plan_id=p.id)
    AND EXISTS (SELECT FROM infrastructure.audit_events e
      WHERE e.entity_type='preventive_plans' AND e.entity_id=p.id
        AND e.action='CREATE' AND e.changes->'after'=to_jsonb(p))
    AND NOT EXISTS (SELECT FROM infrastructure.audit_events e
      WHERE e.entity_type='preventive_plans' AND e.entity_id=p.id AND e.action<>'CREATE')
  RETURNING to_jsonb(p) INTO STRICT removed;

  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
  VALUES(session_user::text,'preventive_plans',target_id,'UPDATE',
    jsonb_build_object('op','DELETE_TEST','reason','Cleanup U-PP-027 on U-SYS-004',
                       'before',removed,'after',NULL));
  SET LOCAL ROLE astircmms_user;
  REVOKE astir_infra_owner FROM CURRENT_USER GRANTED BY CURRENT_USER RESTRICT;
  IF pg_has_role(session_user,'astir_infra_owner','SET,USAGE')
  THEN RAISE EXCEPTION 'Unexpected membership. Rolling back.'; END IF;
  RAISE NOTICE 'Removed U-PP-027 only. Audit and numbering retained.';
EXCEPTION WHEN NO_DATA_FOUND THEN
  RAISE EXCEPTION 'No exact match for test package v1 and audit. Nothing removed.';
END
$cleanup$;

