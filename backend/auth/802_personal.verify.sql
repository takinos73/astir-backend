-- Read only. No hashes, secrets or activation codes returned.
SELECT t.id,t.name,t.role,t.active,t.is_user,
  CASE WHEN NOT t.active OR NOT t.is_user THEN 'DISABLED'
       WHEN c.password_hash IS NOT NULL THEN 'PERSONAL'
       WHEN c.enrolled THEN 'RESET REQUIRED'
       WHEN c.expires_at>now() THEN 'INVITED / ROLE'
       ELSE 'ROLE' END AS login_mode,
  c.expires_at AS invitation_expires_at,
  (SELECT max(recorded_at) FROM cmms_auth.access_events e
   WHERE e.technician_id=t.id AND e.action='RECOVERY') AS last_recovery
FROM public.technicians t LEFT JOIN cmms_auth.personal_credentials c ON c.technician_id=t.id
WHERE t.is_user IS TRUE OR c.technician_id IS NOT NULL
ORDER BY t.id;
