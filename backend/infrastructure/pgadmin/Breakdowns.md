# Utilities 6.4 · Breakdowns

## Activation

1. Confirm a current backup. Use a fresh pgAdmin Query Tool on ASTIR CMMS - PROD NEW, database `astircmms`, session user `astir_cmms_prod`, current role `astircmms_user`, Auto-commit ON.
2. Run [066_preventive.verify.sql](066_preventive.verify.sql) before installation. Expect 27 OK. Stop on any discrepancy.
3. Run [067_breakdowns.up.sql](067_breakdowns.up.sql) once as one complete DO statement. The installation checks the prior and resulting registry.
4. Run [068_breakdowns.verify.sql](068_breakdowns.verify.sql). Expect 30 OK. This replaces 066 as the verification for the expanded schema.
5. Deploy the matching application build. With the existing Utilities writer, mapping, inventory and profiles enabled, set `UTILITIES_BREAKDOWNS_ENABLED=true` on the backend, deploy and reload. The feature defaults to off. No new credentials.
6. As Admin, check System View → Equipment or Maintenance Areas → View → Breakdowns. Locations Explorer remains read-only. Check both themes. Use a test database for simulated failures. Live records persist.

## Operating rules

- An incident has a separate U-BD number. Start work, assign zero or more tasks and log actual minutes and work for each assigned task before Restore. Assignment records the active technician in Utilities only. No technician inbox, notification or Production write.
- Record times in the browser's local time zone. At Restore, enter separate intervals for target downtime, supply interruptions and each line stop. Line names are manual. Use consistent identifiers. Confirm an empty list only when all three effects were zero. Until restoration, impact is pending.
- Totals merge overlapping intervals within each incident. Line minutes sum the merged durations per normalized line. Unique minutes merge across all lines. These are incident figures. They are not plant KPI. For a redundant compressor, one hour of DOWN with no other intervals gives 60 / 0 / 0.
- Close moves a restored incident into History. Verify records the Admin and reason before or after Close. Reopen starts a new period at server time under the same number. Previous intervals stay in the report. Verification resets and prior values remain in audit. Entered intervals have no direct edit action in this version.
- Active incidents block target relocation and archiving. Closed history uses the saved target label. No hard delete, no migration, no Production synchronization. Avoid duplicate entry for assets still maintained in Production.

## Disable and recovery

Set `UTILITIES_BREAKDOWNS_ENABLED=false` and redeploy to hide the tab and remove these routes. The database guard remains active. Re-enable to resolve outstanding incidents. [067_breakdowns.down.sql](067_breakdowns.down.sql) is only for an empty module after disabling. It refuses to remove any breakdown records.

## Local checks

Run `node backend/infrastructure/pgadmin/build.cjs --check`, `node backend/infrastructure/tests/api.cjs` and `node backend/infrastructure/tests/pgadmin.cjs`. Set `UT_PREVENTIVE_BROWSER=1` for the additional Chrome integration tests. These use a disposable in-memory registry and a local test roster.
