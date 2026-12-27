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

## 6.4.1 · Reversible deletion

1. Confirm a current backup and the same pgAdmin connection described above. Run [068_breakdowns.verify.sql](068_breakdowns.verify.sql) and expect 30 OK.
2. Execute [069_breakdown_recovery.up.sql](069_breakdown_recovery.up.sql) once as a complete DO statement. Run [070_breakdown_recovery.verify.sql](070_breakdown_recovery.verify.sql) and expect 33 OK before deploying the matching application build. No new environment variable or role is needed. Reload any existing browser sessions before the first deletion.
3. Use System View → Equipment or Maintenance Areas → View → Breakdowns as Admin. Delete BD moves the entire incident to Deleted. Recover BD returns it to its previous state. A deleted incident no longer blocks moving or archiving the target. Restore an archived target before accessing its incidents.
4. Delete Task marks one task inside the incident. Deleted Tasks lists these separately. Done and Restore ignore deleted tasks. Recover Task restores the previous task status. Reopen a restored or closed incident first if recovering an unfinished task. Completed tasks may be recovered directly. A separately deleted task stays deleted after parent recovery.
5. Each operation requires the displayed U-BD number and a reason. The server checks the target, version and number and journals before/after snapshots with the actor. No rows or numbers are erased. Removed tasks are omitted from ordinary reports. Changing a task does not change impact intervals or their verification.

In 6.4.1 assignment and completion timestamps are server entry times. Duration is manually entered in minutes (1–9999). Impact intervals must fit between episode start and restoration.

To roll back 6.4.1, recover all deleted items first, pause Utilities BD writes and use [069_breakdown_recovery.down.sql](069_breakdown_recovery.down.sql). It refuses to remove pending deletions. Recheck 068 before reverting the application. Older builds cannot interpret deletion markers. If recovery is impractical, disable the feature and retain the schema instead.

## 6.4.2 · Actual restoration work

1. Confirm a current backup. Run [070_breakdown_recovery.verify.sql](070_breakdown_recovery.verify.sql) on PROD NEW. Expect 33 OK. Prepare the matching application build before upgrading.
2. Pause Utilities breakdown completions during the transition. Run [071_breakdown_time.up.sql](071_breakdown_time.up.sql) once as one DO statement. Run [072_breakdown_time.verify.sql](072_breakdown_time.verify.sql) and expect 36 OK. Deploy the new application and refresh open tabs before resuming Done. Older forms send minutes only and will be rejected. No new environment variable or role.
3. Done logs the assigned technician's actual interval for the current In Progress episode. Historical Task logs completed work for a selected restored episode, including after closure or reopening. It leaves status, downtime and verification untouched. Times use the browser's local zone and are sent as UTC instants. Entry time and actor remain separate.
4. The duration is computed in whole minutes from 1 to 9999. The start must be on or after the episode start. The end must be no later than restoration or the current time. Adjacent shifts are allowed. A technician cannot overlap another non-deleted timed Utilities BD task, including on another target. Recovery rechecks these rules. Production, planned tasks, preventive visits and legacy durations without timestamps are outside this check.
5. Before any timed work exists, [071_breakdown_time.down.sql](071_breakdown_time.down.sql) restores the 6.4.1 writer. Recheck 070 before returning to the earlier application. Once timed work exists, retain 071 and use a forward fix. Do not run older downgrade scripts.

## Disable and recovery

Set `UTILITIES_BREAKDOWNS_ENABLED=false` and redeploy to hide the tab and remove these routes. The database guard remains active. Re-enable to resolve outstanding incidents. [067_breakdowns.down.sql](067_breakdowns.down.sql) is only for an empty module after disabling. It refuses to remove any breakdown records.

## Local checks

Run `node backend/infrastructure/pgadmin/build.cjs --check`, `node backend/infrastructure/tests/api.cjs` and `node backend/infrastructure/tests/pgadmin.cjs`. Set `UT_PREVENTIVE_BROWSER=1` for the additional Chrome integration tests. These use a disposable in-memory registry and a local test roster.
