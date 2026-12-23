-- Empty installation only. No CASCADE, no removal of user data.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $$
BEGIN
  IF obj_description(to_regnamespace('infrastructure'),'pg_namespace')
      IS DISTINCT FROM 'ASTIR CMMS registry 001' THEN
    RAISE EXCEPTION 'Not a registry 001 installation';
  END IF;
END $$;
LOCK TABLE infrastructure.categories, infrastructure.systems, infrastructure.locations,
  infrastructure.assets, infrastructure.audit_events IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM infrastructure.audit_events)
    OR EXISTS (SELECT FROM infrastructure.systems)
    OR EXISTS (SELECT FROM infrastructure.locations)
    OR EXISTS (SELECT FROM infrastructure.assets)
    OR (SELECT count(*) FROM infrastructure.categories) <> 2
    OR NOT EXISTS (SELECT FROM infrastructure.categories WHERE code='UTILITIES' AND name='Utilities' AND archived_at IS NULL)
    OR NOT EXISTS (SELECT FROM infrastructure.categories WHERE code='FACILITIES_FIRE' AND name='Facilities & Fire Protection' AND archived_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'Registry contains data or changed seeds. Refusing rollback.';
  END IF;
END $$;

DROP TABLE infrastructure.assets RESTRICT;
DROP TABLE infrastructure.locations RESTRICT;
DROP TABLE infrastructure.systems RESTRICT;
DROP TABLE infrastructure.categories RESTRICT;
DROP TABLE infrastructure.audit_events RESTRICT;
DROP FUNCTION infrastructure.reject_change() RESTRICT;
DROP FUNCTION infrastructure.log_change() RESTRICT;
DROP FUNCTION infrastructure.prepare_record() RESTRICT;
DROP FUNCTION infrastructure.name_key(text) RESTRICT;
DROP SEQUENCE infrastructure.machine_no, infrastructure.area_no,
  infrastructure.location_no, infrastructure.system_no RESTRICT;
DROP SCHEMA infrastructure RESTRICT;
COMMIT;
