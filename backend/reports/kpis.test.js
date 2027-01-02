import test from "node:test";
import assert from "node:assert/strict";
import { mountMaintenanceKpis, mountMttrKpi } from "./kpis.js";

test("KPI response shapes, ordering and date/line parameters", async () => {
  const routes = new Map();
  const app = { get(path, handler) { routes.set(path, handler); } };
  const rows = [{ id: 2, minutes: "15", line: null }, { id: 1, minutes: 0, line: "L1" }];
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows };
    }
  };
  mountMaintenanceKpis(app, pool);
  mountMttrKpi(app, pool);
  assert.equal(routes.size, 10);
  const query = { from: "2026-12-27", to: "2027-01-03", line: " F2 " };
  for (const [path, handler] of routes) {
    let answer;
    await handler({ query }, { json(value) { answer = value; } });
    assert.equal(calls.length, 1, path);
    const { sql, params } = calls.pop();
    assert.match(sql, /SELECT/i);
    if (path.startsWith("/kpis/breakdowns/report-")) {
      assert.deepEqual(params, ["2026-12-27", "2027-01-03", "F2"]);
      assert.ok(sql.includes("b.started_at >= $1::date"));
      assert.ok(sql.includes("($2::date + INTERVAL '1 day')"));
      assert.ok(sql.includes("l.name = $3"));
    } else {
      assert.equal(params, undefined);
    }
    const list = ["/kpis/mttr", "/kpis/overdue/top-assets", "/kpis/breakdowns/report-by-line"];
    assert.deepEqual(answer, list.includes(path) ? rows : rows[0], path);
  }
});
