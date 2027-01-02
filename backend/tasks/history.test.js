import assert from "node:assert/strict";
import test from "node:test";
import { createExecutionHistory } from "./history.js";

const since = "2027-01-02T00:00:00.000Z";
const until = "2027-01-05T00:00:00.000Z";

async function read(method, query, rows = []) {
  const calls = [];
  const handlers = createExecutionHistory({
    async query(sql, params) {
      calls.push({ sql, params });
      if (rows instanceof Error) throw rows;
      return { rows };
    }
  });
  const response = {
    code: 200,
    status(code) { this.code = code; return this; },
    json(data) { this.body = data; }
  };
  await handlers[method]({ query }, response);
  return { ...response, calls };
}

test("History and Asset View bind optional date and asset filters in order", async () => {
  for (const [query, params] of [
    [{}, []],
    [{ assetId: "7" }, ["7"]],
    [{ since, until }, [since, until]],
    [{ since, until, assetId: "7" }, [since, until, "7"]]
  ]) {
    const { code, calls, body } = await read("list", query);
    assert.equal(code, 200);
    assert.deepEqual(body, []);
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.deepEqual(call.params, params);
    assert.equal(call.sql.includes("e.executed_at >= $1::timestamptz AND e.executed_at < $2::timestamptz"), !!query.since);
    if (query.assetId) assert.ok(call.sql.includes("AND e.asset_id = $" + params.length + "::bigint"));
    else assert.doesNotMatch(call.sql, /AND e\.asset_id = \$/);
    assert.match(call.sql, /ORDER BY e\.executed_at DESC/);
  }
});

test("Invalid or ambiguous periods and asset IDs fail before querying", async () => {
  for (const query of [
    { since }, { until }, { since, until: since }, { since: until, until: since },
    { since: "bad", until }, { since: [since], until },
    ...["", "0", "01", "-1", "2.5", "9007199254740992", ["1", "2"]].map(assetId => ({ assetId }))
  ]) {
    const { code, body, calls } = await read("list", query);
    assert.equal(code, 400);
    assert.deepEqual(body, { error: "assetId" in query ? "Invalid asset ID" : "Invalid execution period" });
    assert.equal(calls.length, 0);
  }
});

test("Keep PP, incident and attachment details in the full execution list", async () => {
  const rows = [
    { id: 8, breakdown_id: 3, scheduled_maintenance_id: null, attachment_count: 2 },
    { id: 5, preventive_package_visit_id: "7", preventive_package_duration_min: "40" }
  ];
  const { calls, body } = await read("list", { assetId: "1" }, rows);
  assert.deepEqual(body, rows);
  for (const field of ["breakdown_title", "scheduled_maintenance_title", "maintenance_report_code",
    "preventive_package_visit_id", "preventive_package_duration_min", "preventive_package_task_count",
    "attachment_count", "preventive_attachment_count"]) {
    assert.ok(calls[0].sql.includes("AS " + field + ","), field);
  }
  assert.match(calls[0].sql, /b_migrated\.legacy_task_id = t\.id/);
});

test("Completed returns the unfiltered count as an object, including zero", async () => {
  for (const completed of [0, 25]) {
    const { code, calls, body } = await read("count", { since, until }, [{ completed }]);
    assert.equal(code, 200);
    assert.deepEqual(body, { completed });
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql.trim(), /^SELECT COUNT\(\*\)::int AS completed\s+FROM task_executions$/);
  }
});

test("Both endpoints preserve the database error response", async t => {
  t.mock.method(console, "error", () => {});
  for (const method of ["list", "count"]) {
    const { code, body } = await read(method, {}, new Error("offline"));
    assert.equal(code, 500);
    assert.deepEqual(body, { error: "offline" });
  }
});
