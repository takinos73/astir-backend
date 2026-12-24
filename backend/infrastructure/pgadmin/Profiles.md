# Utilities 6.1 • Equipment and maintenance area profiles

The View action uses the existing 5.4 inventory for active records. It works
without the profile extension. Linked Equipment uses the explicit area code.
The technical editor and camera require the extension and the existing Admin
session, inventory, reader and writer. No Production mapping is performed.

## Enable persistent fields

1. Confirm a current backup. In a fresh pgAdmin Query Tool on ASTIR CMMS - PROD NEW
   use Auto-commit ON, database astircmms, session user astir_cmms_prod and current role astircmms_user.
2. Run 060_inventory.verify.sql before installation. Expect 20 OK.
3. Execute the entire 061_profiles.up.sql once. Stop on any error.
4. Run 062_profiles.verify.sql. Expect 22 OK. Use this check after installation.
5. Deploy frontend and backend together. Set UTILITIES_PROFILES_ENABLED=true
   on the backend, keeping the previous Utilities flags and credentials.
6. Reload and open Utilities → System View → Equipment → View. Test both
   themes and open Maintenance Areas → View → Linked Equipment.
   Verify saved details by closing and reopening the card.

Edit changes the registry. Technical Information has its own editor. Equipment
operating state does not archive a record or affect Production. A photo or
drawing is re-encoded as JPEG, up to 1280 pixels on the longest side and
350 KiB. Only the current image is retained in infrastructure.asset_profiles.
Keep originals separately. The audit log records metadata, never image bytes.
The list does not download images. Each profile is loaded on demand.

## Recovery

Disable UTILITIES_PROFILES_ENABLED and redeploy to stop profile reads and
writes without deleting data. Revert the release for the previous list UI.
061_profiles.down.sql is for an empty extension only and refuses to run
when any profile exists. After an approved empty downgrade verify 20 OK with
060_inventory.verify.sql. Do not run older downgrade scripts with profiles installed.
