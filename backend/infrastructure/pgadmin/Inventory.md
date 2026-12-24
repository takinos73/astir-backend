# Utilities 5.4 · Inventory and system icons

The existing Admin session, mapping feature, reader and writer are required.
Only the infrastructure schema changes. The installer adds two reader views
and one writer routine. It does not import Production assets.

## Activation

1. Confirm a current backup. Use a fresh pgAdmin Query Tool on ASTIR CMMS - PROD NEW
   with Auto-commit on. Database `astircmms`, session user `astir_cmms_prod`,
   current role `astircmms_user`.
2. Run `058_mapping.verify.sql` before installation. Expect 18 OK rows.
3. Execute all of `059_inventory.up.sql` once. Stop on any error.
4. Execute `060_inventory.verify.sql`. Expect 20 OK rows before enabling the feature.
5. Deploy the matching API and frontend. Enable `UTILITIES_INVENTORY_ENABLED=true`
   on the backend, keeping the existing Utilities settings. Refresh the browser.
6. Check a known system, its approved locations and counts. Check the icon picker,
   Archive tab, History and both themes. Only save intended changes in production.

## Behaviour and recovery

- Edits keep the system and code. Choose an approved location and an optional
  active area in that same location for equipment. Refresh stale forms.
- Active equipment blocks area archival. Any linked equipment, including archived
  equipment, blocks moving an area. Restore the location approval and parent area
  before restoring dependent equipment.
- Archived assets retain their audit history, name within the system/location
  and serial number reservation. Use Restore to reactivate an existing record.
- Set `UTILITIES_INVENTORY_ENABLED=false` and redeploy to hide inventory management.
  Archived rows remain archived. This does not undo saved edits.
- For a separately approved database rollback, disable the feature first, then
  run `059_inventory.down.sql` and verify 18 OK rows with `058_mapping.verify.sql`.
  This removes the 5.4 interfaces only. Keep the 5.3 mapping installation.
