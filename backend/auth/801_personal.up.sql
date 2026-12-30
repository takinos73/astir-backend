-- Run once in pgAdmin on astircmms, PROD NEW. No change to public or existing sessions.
DO $install$
BEGIN
  PERFORM set_config('search_path','pg_catalog',true);
  IF current_database()<>'astircmms' OR to_regclass('cmms_auth.utilities_sessions') IS NULL
    OR session_user<>'astir_cmms_prod' OR current_user<>'astircmms_user'
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='cmms_auth' AND nspowner=current_user::regrole)
    OR NOT has_schema_privilege('cmms_auth','CREATE')
    OR EXISTS (SELECT FROM pg_namespace n, LATERAL aclexplode(n.nspacl) g
      WHERE n.nspname='cmms_auth' AND g.grantee<>n.nspowner)
  THEN RAISE EXCEPTION 'Check database, session schema and owner'; END IF;
  CREATE TABLE cmms_auth.personal_credentials(
    technician_id integer PRIMARY KEY CHECK(technician_id>0),
    login_role text NOT NULL,
    enrolled boolean NOT NULL DEFAULT false,
    password_hash text,
    token_hash text UNIQUE,
    expires_at timestamptz,
    changed_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((token_hash IS NULL)=(expires_at IS NULL)),
    CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
    CHECK (password_hash IS NULL OR enrolled),
    CHECK (password_hash IS NOT NULL OR token_hash IS NOT NULL)
  );
  CREATE TABLE cmms_auth.access_events(
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_id integer NOT NULL,
    technician_id integer NOT NULL,
    action text NOT NULL CHECK(action IN ('ISSUE','RESET','ACTIVATE','RECOVERY','RECOVERY_DENIED'))
  );
  REVOKE ALL ON cmms_auth.personal_credentials,cmms_auth.access_events FROM PUBLIC;
  IF EXISTS(SELECT FROM pg_class c,LATERAL aclexplode(c.relacl) g
    WHERE c.oid IN ('cmms_auth.personal_credentials'::regclass,'cmms_auth.access_events'::regclass)
      AND g.grantee<>c.relowner)
  THEN RAISE EXCEPTION 'Unexpected credential grants'; END IF;
END $install$;
