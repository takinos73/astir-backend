-- Read only. Run as the personal inspector BEFORE 057 up, after verifying 056 as PROD NEW.
WITH inventory AS (
 SELECT count(*) FILTER (WHERE archived_at IS NULL) AS active_assets
 FROM infrastructure.assets
)
SELECT current_database() AS database_name, current_user AS inspector,
       active_assets, to_regclass('infrastructure.system_locations') IS NOT NULL AS mapping_exists,
       CASE WHEN current_database()='astircmms'
              AND current_user='astir_infra_inspector' AND session_user=current_user
              AND active_assets=0 AND to_regclass('infrastructure.system_locations') IS NULL
            THEN 'OK' ELSE 'REVIEW' END AS flag
FROM inventory;
