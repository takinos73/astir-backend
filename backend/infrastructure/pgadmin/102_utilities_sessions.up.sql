-- PROD NEW, astircmms. Run once before enabling UTILITIES_PERSISTENT_SESSIONS.
-- Session records are isolated from both maintenance schemas and their readers.
DO $sessions$
BEGIN
 IF current_database()<>'astircmms' OR session_user<>'astir_cmms_prod'
    OR current_user<>'astircmms_user' THEN RAISE EXCEPTION 'Check PROD NEW identity'; END IF;
 IF EXISTS(SELECT FROM pg_catalog.pg_namespace WHERE nspname='cmms_auth')
 THEN RAISE EXCEPTION 'cmms_auth already exists. Verify before proceeding.'; END IF;
 CREATE SCHEMA cmms_auth;
 REVOKE ALL ON SCHEMA cmms_auth FROM PUBLIC;
 CREATE TABLE cmms_auth.utilities_sessions (
   selector text PRIMARY KEY CHECK(selector ~ '^[0-9a-f]{64}$'),
   secret_hash text NOT NULL UNIQUE CHECK(secret_hash ~ '^[0-9a-f]{64}$'),
   technician_id integer NOT NULL CHECK(technician_id>0),
   login_role text NOT NULL CHECK(login_role IN ('admin','planner','technician')),
   created_at timestamptz NOT NULL DEFAULT now(),
   refreshed_at timestamptz NOT NULL DEFAULT now()
 );
 REVOKE ALL ON cmms_auth.utilities_sessions FROM PUBLIC;
 CREATE INDEX utilities_session_refresh ON cmms_auth.utilities_sessions(refreshed_at);
 IF EXISTS(SELECT FROM pg_catalog.pg_class c CROSS JOIN LATERAL
   pg_catalog.aclexplode(c.relacl) g WHERE c.oid='cmms_auth.utilities_sessions'::regclass
    AND g.grantee<>c.relowner) OR EXISTS(SELECT FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL
   pg_catalog.aclexplode(n.nspacl) g WHERE n.nspname='cmms_auth' AND g.grantee<>n.nspowner)
 THEN RAISE EXCEPTION 'Unexpected grants'; END IF;
END $sessions$;
