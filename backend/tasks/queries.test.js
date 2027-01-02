import assert from "node:assert/strict";
import test from "node:test";
import { createTaskQueries } from "./queries.js";

async function list(rows) {
  const calls = [];
  const pool = {
    async query(sql) {
      calls.push(sql);
      if (rows instanceof Error) throw rows;
      return { rows };
    }
  };
  const response = {
    code: 200,
    status(code) { this.code = code; return this; },
    json(data) { this.body = data; }
  };
  await createTaskQueries(pool).list({}, response);
  assert.equal(calls.length, 1);
  return { ...response, sql: calls[0].replace(/\s+/g, " ") };
}

test("Active work uses one ordered read and returns an empty list when appropriate", async () => {
  const { code, body, sql } = await list([]);
  assert.equal(code, 200);
  assert.deepEqual(body, []);
  assert.match(sql, /^ SELECT /);
  assert.match(sql, /mt.status IN \('Planned', 'Overdue'\) AND mt.deleted_at IS NULL AND a.active = true ORDER BY mt.due_date ASC/);
});

test("Keep incident references, report codes, attachment flags and nulls in database order", async () => {
  const rows = [
    { id: 8, breakdown_id: 37, scheduled_maintenance_id: null, has_preventive_attachments: false },
    { id: 1, breakdown_id: null, scheduled_maintenance_id: 44, maintenance_report_code: "MR-00009" }
  ];
  const { body, sql } = await list(rows);
  assert.deepEqual(body, rows);
  assert.match(sql, /mt.breakdown_id, mt.scheduled_maintenance_id/);
  assert.match(sql, /mr.maintenance_task_id = mt.id/);
  assert.match(sql, /pral.task_id = mt.id \) AS has_preventive_attachments/);
});

test("PP snapshot overrides the library and progress excludes deleted tasks", async () => {
  const { sql } = await list([]);
  assert.ok(sql.includes("COALESCE(ppv.definition_snapshot->>'title', pp.title)"));
  assert.ok(sql.includes("COALESCE((ppv.definition_snapshot->>'interval_months')::int, pp.interval_months)"));
  assert.match(sql, /summary_task.deleted_at IS NULL \) AS preventive_package_task_count/);
  assert.match(sql, /summary_task.deleted_at IS NULL AND summary_task.status = 'Done' \) AS preventive_package_done_count/);
});

test("Database failures preserve the existing HTTP 500 response", async t => {
  t.mock.method(console, "error", () => {});
  const { code, body } = await list(new Error("offline"));
  assert.equal(code, 500);
  assert.deepEqual(body, { error: "offline" });
});
