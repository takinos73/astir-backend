# Utilities 6.2 · Planned Tasks

This release is opt-in. It requires the existing 6.1 profiles, mapping, inventory,
reader and system writer. No new credentials or application roles are required.
No Production tasks are imported, scheduled, notified or updated.

## Operator checklist

1. Confirm a current backup. In a fresh pgAdmin Query Tool on ASTIR CMMS - PROD NEW
   use Auto-commit ON, database `astircmms`, session user `astir_cmms_prod` and
   current role `astircmms_user`.
2. Run [062_profiles.verify.sql](062_profiles.verify.sql) before installation.
   Expect 22 OK. Stop on any other result.
3. Execute the entire [063_planned.up.sql](063_planned.up.sql) once. It uses
   a single DO statement with checks before and after the change. Stop on error.
4. Run [064_planned.verify.sql](064_planned.verify.sql). Expect 24 OK.
   This replaces the 062 check once the additional objects exist.
5. Deploy frontend and backend together. Keep the existing Utilities settings.
   Set `UTILITIES_PLANNED_ENABLED=true` on the backend only after verification.
   Redeploy with the setting, then sign in again as Admin and refresh the browser.
6. In Utilities → System View → Equipment or Maintenance Areas → View, check
   Planned Tasks and History. From the Locations explorer these tabs are read-only.
   Before saving, confirm the work is new to Utilities and is not already managed
   in Production. Saved orders and their audit records persist. There is no delete.
7. For an approved order, verify the assignment, due date, estimated minutes and WO
   print preview. Record Done only for work actually completed. Undo returns it to
   the same due date and retains the previous completion in the audit journal.
   Confirm that the other asset's list is unchanged.

## Recovery

Disable `UTILITIES_PLANNED_ENABLED` and redeploy to hide the tabs and unregister
the API. Data and the open-order archive guard remain in the database. If any orders
exist, keep the schema. Do not remove tables or use the 6.1 rollback script.
Only for an approved, empty installation, [063_planned.down.sql](063_planned.down.sql)
checks and locks the table, refuses populated rollback and restores the 6.1 structure.
Run 062 again after a successful removal.

## Scope and implementation

- Admin session verification is shared with the Utilities API. The only roster read
  is the ID and name of active technicians from public. Assignment does not grant
  access to the panel or publish a task in the Production technician workspace.
- GET and POST use `/api/utilities/systems/:code/assets/:asset/planned`.
  GET accepts zero-based page and history=0 or 1. It serves up to 20 orders and
  summary counts for that target. Due dates follow the Athens calendar.
- CREATE uses a client UUID. EDIT, DONE and UNDO also require the current order
  version. The database locks the active target and checks its revision and system.
  Repeated or stale submissions are rejected. After an uncertain response refresh
  the list before submitting another order.
- The restricted writer calls a single function. Audit events use entity_type
  planned_tasks and changes.op. The inspector can review them. Completed records
  are visible under active profiles. Archiving hides the profile until restored.
- Regenerate bundles with `node backend/infrastructure/pgadmin/build.cjs`.
  Check generated files with the same command plus `--check`.
