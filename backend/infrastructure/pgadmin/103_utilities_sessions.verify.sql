-- PROD NEW. Read only. No credentials in the result.
SELECT CASE WHEN current_database()='astircmms' AND current_user='astircmms_user'
 AND c.relowner=current_user::regrole AND n.nspowner=c.relowner
 AND NOT EXISTS(SELECT FROM pg_catalog.aclexplode(c.relacl) WHERE grantee<>c.relowner)
 AND NOT EXISTS(SELECT FROM pg_catalog.aclexplode(n.nspacl) WHERE grantee<>n.nspowner)
 AND (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_catalog.pg_attribute
      WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped AND attnotnull)
   =ARRAY['selector','secret_hash','technician_id','login_role','created_at','refreshed_at']
 THEN 'OK' ELSE 'REVIEW' END AS flag,
 (SELECT count(*) FROM cmms_auth.utilities_sessions WHERE refreshed_at>now()-interval '365 days') AS sessions
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE c.oid='cmms_auth.utilities_sessions'::regclass;
