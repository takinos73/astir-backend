import assert from "node:assert/strict";
import test from "node:test";
import { createAssetQueries } from "./queries.js";

// No database credentials or network access required.
async function read(name, results, id = "7") {
  const calls = [];
  const handlers = createAssetQueries({
    async query(sql, params) {
      const rows = results[calls.length];
      calls.push({ sql, params });
      assert.match(sql, /^\s*(SELECT|WITH)\b/);
      assert.ok(Array.isArray(rows), "Unexpected query");
      return { rows };
    }
  });
  const response = {
    code: 200,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; }
  };
  await handlers[name]({ params: { id } }, response);
  assert.equal(calls.length, results.length);
  return { ...response, calls };
}

test("Active asset list preserves line ordering and nullable fields", async () => {
  const rows = [{ id: 7, line: "F1", idle_since: null }, { id: 2, line: "L2" }];
  const { calls, body } = await read("list", [rows]);
  assert.match(calls[0].sql, /WHERE a.active = true\s+ORDER BY l.code, a.model, a.serial_number/);
  assert.deepEqual(body, rows);
});

test("Add Asset receives an array of model names", async () => {
  const { body, calls } = await read("models", [[{ model: "A" }, { model: "B" }]]);
  assert.match(calls[0].sql, /SELECT DISTINCT model/);
  assert.deepEqual(body, ["A", "B"]);
});

test("Asset photo takes precedence over model photo, then null", async () => {
  const asset = { id: 7, model: " KAESER ", serial_number: "001" };
  const photo = { id: 5, file_name: "Εικόνα.png" };
  const direct = await read("photo", [[asset], [photo]]);
  assert.deepEqual(direct.body, { source: "ASSET", asset, photo });
  assert.deepEqual(direct.calls.map(c => c.params), [[7], [7]]);
  const shared = await read("photo", [[asset], [], [photo]]);
  assert.deepEqual(shared.body, { source: "MODEL", asset, photo });
  assert.deepEqual(shared.calls[2].params, [asset.model]);
  assert.deepEqual((await read("photo", [[asset], [], []])).body,
    { source: null, asset, photo: null });
  assert.equal((await read("photo", [[]])).code, 404);
});

test("Locations group Greek case variants by highest usage and sort by section", async () => {
  const rows = [
    { section: "ΒΗΤΑ", unit: "ΑΕΡΑ", usage_count: 2 },
    { section: " βητα ", unit: "αερα", usage_count: 4 },
    { section: "Α", unit: "Β", usage_count: 1 },
    { section: null, unit: "Β", usage_count: 2 }
  ];
  const { calls, body } = await read("locations", [rows]);
  assert.deepEqual(calls[0].params, [7]);
  assert.match(calls[0].sql, /deleted_at IS NULL/);
  assert.deepEqual(body, {
    asset_id: 7, locations: [rows[2], { section: "βητα", unit: "αερα", usage_count: 4 }]
  });
});

test("BD and SM preserve zero vs missing downtime, disable caching and distinguish missing assets", async () => {
  const incidents = [{ kind: "BD", down_seconds: 0 }, { kind: "SM", down_seconds: null }];
  const result = await read("incidents", [[{ asset_exists: true, incidents }]]);
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.deepEqual(result.calls[0].params, [7]);
  assert.deepEqual(result.body.incidents, incidents);
  assert.equal(result.body.asset_id, 7);
  assert.equal(new Date(result.body.updated_at).toISOString(), result.body.updated_at);
  assert.equal((await read("incidents", [[{ asset_exists: false }]])).code, 404);
});

test("Invalid IDs never reach PostgreSQL", async () => {
  for (const name of ["photo", "locations", "incidents"]) {
    for (const id of ["0", "-1", "abc", "1.5"]) {
      assert.equal((await read(name, [], id)).code, 400);
    }
  }
});
