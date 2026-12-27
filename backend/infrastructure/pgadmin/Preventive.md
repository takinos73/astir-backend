# Utilities 6.3 · Preventive maintenance

Admin-only extension of 6.2 for active equipment and maintenance areas.
Locations Explorer retains read-only controls. It uses the same Admin session.
A technician recorded on a step gets no additional permissions.
No Production orders, notifications, schedules or KPI are changed or imported.
Avoid duplicating live Production maintenance in Utilities.

## Activation in pgAdmin and Render

1. Confirm a current backup and open a fresh Query Tool on ASTIR CMMS - PROD NEW
   with Auto-commit ON, database `astircmms`, session user `astir_cmms_prod`,
   current role `astircmms_user`.
2. Run [064_planned.verify.sql](064_planned.verify.sql) before installation. Expect 24 OK.
3. Execute [065_preventive.up.sql](065_preventive.up.sql) as a single complete DO statement once.
4. Run [066_preventive.verify.sql](066_preventive.verify.sql). Expect 27 OK.
   Stop on any error or REVIEW. Use 066 for future checks after installation.
5. Deploy the approved frontend and backend together. Keep the existing Utilities
   flags and database credentials. After verifying the database, set
   `UTILITIES_PREVENTIVE_ENABLED=true` on the backend and deploy the setting.
   It also requires Planned Tasks and all existing 6.2 dependencies.
6. Sign in again as Admin. Check both kinds of Utilities profiles. Before
   creating anything, check the selected item code and system. Only enter approved
   real plans. This version does not edit or delete plans.

## Cycle rules

- PP holds an ordered checklist. Done records a technician, minutes, timestamp and
  optional note. Undo is possible during the open cycle. Close requires every step.
- PM holds one step. Done closes the cycle immediately. Closed visits are final.
- Closing snapshots the completed checklist and location, advances one cycle and
  clears the active logs atomically. The next date is anchored to the original
  due day and calendar months. An overdue cycle is never skipped automatically.
- History includes both types and prints one report per cycle. The server uses
  Europe/Athens for the current date. Printed execution times use Athens time.
- The same title cannot repeat for the same target and plan kind.
  Moving or archiving a target with logged work in an open visit is blocked.
  Other archived targets retain their records and become visible again on restore.

## Recovery

Disable `UTILITIES_PREVENTIVE_ENABLED` and redeploy to hide the tab and remove
the routes. The database and in-progress visit guard remain. Re-enable the feature
to finish or undo open steps. Never downgrade a populated installation.
Only for approved removal of an empty installation, run
[065_preventive.down.sql](065_preventive.down.sql) and verify 24 OK with 064.
The rollback refuses existing plans or visits.

## Verification

Run the following from the repository root with the test dependencies available.
The database fixture uses PGlite. The optional browser integration uses loopback,
a simulated identity and technician roster, and a captured print document.

```powershell
node backend/infrastructure/pgadmin/build.cjs --check
node backend/infrastructure/tests/api.cjs
node backend/infrastructure/tests/ui.cjs
$env:UT_PREVENTIVE_BROWSER = '1'
node backend/infrastructure/tests/pgadmin.cjs
```

The feature uses GET and POST at
`/api/utilities/systems/:code/assets/:asset/preventive`. GET accepts kind
PP, PM or history and a zero-based page of ten results. POST accepts CREATE,
DONE, UNDO and CLOSE with target revision and plan UUID. Existing plans require
the current version. On uncertain saves, refresh before retrying.
Edit the generator in `preventive.cjs` and rerun `node backend/infrastructure/pgadmin/build.cjs`
when changing installation scripts.
