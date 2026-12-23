-- ASTIR CMMS | Registry v1. Run only on an empty, approved target as a dedicated owner.
-- Deliberately fail on any existing schema. No role grants or application connection.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA infrastructure;
COMMENT ON SCHEMA infrastructure IS 'ASTIR CMMS registry 001';
REVOKE ALL ON SCHEMA infrastructure FROM PUBLIC;

CREATE FUNCTION infrastructure.name_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT lower(btrim(regexp_replace(value, '[[:space:]]+', ' ', 'g')))
$$;

CREATE TABLE infrastructure.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code IN ('UTILITIES','FACILITIES_FIRE')),
  name text NOT NULL CHECK (infrastructure.name_key(name) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  active_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN id END) STORED UNIQUE
);
INSERT INTO infrastructure.categories (code, name, archived_at)
VALUES ('UTILITIES','Utilities',NULL), ('FACILITIES_FIRE','Facilities & Fire Protection',now());

CREATE TABLE infrastructure.systems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES infrastructure.categories(id) ON DELETE RESTRICT,
  code text NOT NULL UNIQUE,
  name text NOT NULL CHECK (infrastructure.name_key(name) <> ''),
  icon text,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  active_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN id END) STORED UNIQUE,
  active_category_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN category_id END) STORED
    REFERENCES infrastructure.categories(active_id) ON DELETE RESTRICT,
  UNIQUE (id,category_id)
);
CREATE UNIQUE INDEX systems_name_uq ON infrastructure.systems(category_id,infrastructure.name_key(name));

CREATE TABLE infrastructure.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL CHECK (infrastructure.name_key(name) <> ''),
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  active_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN id END) STORED UNIQUE
);
CREATE UNIQUE INDEX locations_name_uq ON infrastructure.locations(infrastructure.name_key(name));

-- A stored category key allows PostgreSQL to enforce cross-system area membership.
-- The write trigger always derives it from the selected system.
CREATE TABLE infrastructure.assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  system_id uuid NOT NULL,
  category_id uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES infrastructure.locations(id) ON DELETE RESTRICT,
  area_id uuid,
  code text NOT NULL UNIQUE,
  name text NOT NULL CHECK (infrastructure.name_key(name) <> ''),
  kind text NOT NULL CHECK (kind IN ('AREA','EQUIPMENT')),
  description text,
  bounds text,
  equipment_type text,
  maker text,
  model text,
  serial_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT valid_asset_kind CHECK (
    (kind='AREA' AND area_id IS NULL AND NULLIF(infrastructure.name_key(bounds),'') IS NOT NULL
      AND equipment_type IS NULL AND maker IS NULL AND model IS NULL AND serial_number IS NULL)
    OR
    (kind='EQUIPMENT' AND bounds IS NULL AND NULLIF(infrastructure.name_key(equipment_type),'') IS NOT NULL)
  ),
  FOREIGN KEY (system_id,category_id) REFERENCES infrastructure.systems(id,category_id) ON DELETE RESTRICT,
  -- The nullable keys below let archived children retain historical links.
  active_system_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN system_id END) STORED
    REFERENCES infrastructure.systems(active_id) ON DELETE RESTRICT,
  active_location_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN location_id END) STORED
    REFERENCES infrastructure.locations(active_id) ON DELETE RESTRICT,
  area_key uuid GENERATED ALWAYS AS (CASE WHEN kind='AREA' THEN id END) STORED,
  UNIQUE (area_key,location_id,category_id),
  FOREIGN KEY (area_id,location_id,category_id)
    REFERENCES infrastructure.assets(area_key,location_id,category_id) ON DELETE RESTRICT,
  active_area_key uuid GENERATED ALWAYS AS (CASE WHEN kind='AREA' AND archived_at IS NULL THEN id END) STORED UNIQUE,
  active_parent_id uuid GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN area_id END) STORED
    REFERENCES infrastructure.assets(active_area_key) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX assets_name_uq ON infrastructure.assets(system_id,location_id,infrastructure.name_key(name));
CREATE UNIQUE INDEX assets_serial_uq ON infrastructure.assets(infrastructure.name_key(serial_number)) WHERE serial_number IS NOT NULL;
CREATE INDEX assets_location_idx ON infrastructure.assets(location_id);
CREATE INDEX assets_area_idx ON infrastructure.assets(area_id) WHERE area_id IS NOT NULL;

CREATE TABLE infrastructure.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_ref text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('CREATE','UPDATE','ARCHIVE','RESTORE')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changes jsonb NOT NULL
);
CREATE INDEX audit_entity_idx ON infrastructure.audit_events(entity_type,entity_id,occurred_at);

CREATE SEQUENCE infrastructure.system_no;
CREATE SEQUENCE infrastructure.location_no;
CREATE SEQUENCE infrastructure.area_no;
CREATE SEQUENCE infrastructure.machine_no;

CREATE FUNCTION infrastructure.prepare_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  prefix text;
  seq_no bigint;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.code IS DISTINCT FROM OLD.code
      OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'Registry identity is immutable' USING ERRCODE='23514';
  END IF;
  NEW.name := btrim(NEW.name);
  IF TG_TABLE_NAME='categories' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='assets' THEN
    SELECT s.category_id INTO NEW.category_id FROM infrastructure.systems s WHERE s.id=NEW.system_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown system' USING ERRCODE='23503'; END IF;
    IF TG_OP='UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind THEN
      RAISE EXCEPTION 'Cannot change asset kind' USING ERRCODE='23514';
    END IF;
    NEW.serial_number := CASE WHEN infrastructure.name_key(NEW.serial_number) <> '' THEN btrim(NEW.serial_number) END;
    NEW.model := NULLIF(btrim(NEW.model),'');
    NEW.maker := NULLIF(btrim(NEW.maker),'');
    NEW.equipment_type := NULLIF(btrim(NEW.equipment_type),'');
    NEW.bounds := NULLIF(btrim(NEW.bounds),'');
  END IF;
  IF TG_TABLE_NAME IN ('systems','assets') THEN
    IF TG_OP='UPDATE' AND NEW.category_id IS DISTINCT FROM OLD.category_id THEN
      RAISE EXCEPTION 'Cannot move a record to another category' USING ERRCODE='23514';
    END IF;
    SELECT CASE c.code WHEN 'UTILITIES' THEN 'U-' ELSE 'F-' END INTO prefix
      FROM infrastructure.categories c WHERE c.id=NEW.category_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown category' USING ERRCODE='23503'; END IF;
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.code IS NOT NULL THEN RAISE EXCEPTION 'Codes are generated' USING ERRCODE='23514'; END IF;
    IF TG_TABLE_NAME='locations' THEN
      prefix := 'LOC-'; seq_no := nextval('infrastructure.location_no');
    ELSIF TG_TABLE_NAME='systems' THEN
      prefix := prefix || 'SYS-'; seq_no := nextval('infrastructure.system_no');
    ELSIF NEW.kind='AREA' THEN
      prefix := prefix || 'Z-'; seq_no := nextval('infrastructure.area_no');
    ELSE
      prefix := prefix || 'M-'; seq_no := nextval('infrastructure.machine_no');
    END IF;
    NEW.code := prefix || lpad(seq_no::text,greatest(3,length(seq_no::text)),'0');
  END IF;
  RETURN NEW;
END $$;

-- Only the isolated owner writes the journal. Future runtime roles must not own these objects.
CREATE FUNCTION infrastructure.log_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  operation text := 'CREATE';
  previous jsonb;
BEGIN
  IF TG_OP='UPDATE' THEN
    previous := to_jsonb(OLD);
    IF previous = to_jsonb(NEW) THEN RETURN NULL; END IF;
    operation := CASE
      WHEN OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN 'ARCHIVE'
      WHEN OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL THEN 'RESTORE'
      ELSE 'UPDATE' END;
  END IF;
  INSERT INTO infrastructure.audit_events(actor_ref,entity_type,entity_id,action,changes)
  VALUES (coalesce(nullif(current_setting('infrastructure.actor_ref',true),''),session_user::text),
          TG_TABLE_NAME,NEW.id,operation,jsonb_build_object('before',previous,'after',to_jsonb(NEW)));
  RETURN NULL;
END $$;

CREATE FUNCTION infrastructure.reject_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Operation % forbidden on %', TG_OP,TG_TABLE_NAME USING ERRCODE='23514';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categories','systems','locations','assets'] LOOP
    EXECUTE format('CREATE TRIGGER prepare BEFORE INSERT OR UPDATE ON infrastructure.%I FOR EACH ROW EXECUTE FUNCTION infrastructure.prepare_record()',t);
    EXECUTE format('CREATE TRIGGER record_event AFTER INSERT OR UPDATE ON infrastructure.%I FOR EACH ROW EXECUTE FUNCTION infrastructure.log_change()',t);
    EXECUTE format('CREATE TRIGGER archive_only BEFORE DELETE OR TRUNCATE ON infrastructure.%I FOR EACH STATEMENT EXECUTE FUNCTION infrastructure.reject_change()',t);
  END LOOP;
END $$;
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON infrastructure.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION infrastructure.reject_change();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA infrastructure FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA infrastructure FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA infrastructure FROM PUBLIC;
COMMIT;
