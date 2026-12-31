const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function fixture() {
  const window = new EventTarget();
  const document = new EventTarget();
  const navigator = {onLine: true};
  const timers = new Map();
  const source = fs.readFileSync(path.join(__dirname, "../frontend/js/core/dataRefresh.js"), "utf8");
  vm.runInNewContext(source, {
    window, document, navigator, AbortController,
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  let view = {key: "tasks", seconds: 90};
  let editing = false;
  const calls = [];
  const sync = window.createDataRefresh({
    context: () => view,
    blocked: () => editing,
    read: (target, signal, valid) => new Promise(resolve => calls.push({target, signal, valid, resolve}))
  });
  return {
    sync, calls,
    expectTimers: (...delays) => assert.deepEqual([...timers.values()], delays),
    tick() {
      const fn = timers.keys().next().value;
      timers.delete(fn);
      fn();
    },
    switchTo(value) { view = value; sync(); },
    edit(value) { editing = value; },
    hide(value) { document.hidden = value; document.dispatchEvent(new Event("visibilitychange")); },
    online(value) { navigator.onLine = value; window.dispatchEvent(new Event(value ? "online" : "offline")); }
  };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

function assetFixture() {
  const pending = [];
  const rendered = [];
  const status = {};
  const panel = {getClientRects: () => [1], querySelectorAll: () => []};
  const state = {currentAssetSerial: "A", tasksData: [], executionsData: []};
  const user = {cmmsRole: "technician", cmmsTechnicianId: "1"};
  const browser = {
    state, API: "", currentUserRole: "technician", navigator: {onLine: true},
    localStorage: {getItem: key => user[key]},
    normalizeTechnicianRole: role => role,
    document: {
      body: {classList: {contains: () => true}},
      getElementById: id => ({assetViewOverlay: panel, assetRefreshStatus: status})[id],
      querySelector: () => null, querySelectorAll: () => [], addEventListener() {}
    },
    MutationObserver: class { observe() {} },
    assetIncidentsCurrentId: () => 1,
    renderRefreshedAsset: (serial, rows) => rendered.push([serial, rows[0].title]),
    fetch: url => new Promise(resolve => pending.push({
      url, finish: title => resolve({ok: true, json: async () => Array.isArray(title) ? title : [{title}]})
    })),
    AbortController, addEventListener() {}, setTimeout() {}, clearTimeout() {}
  };
  browser.window = browser;
  const context = vm.createContext(browser);
  for (const file of ["core/dataRefresh.js", "workspaceRefresh.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../frontend/js", file), "utf8"), context);
  }
  return {refresh:browser.workspaceRefresh, browser, pending, state, rendered, status, user};
}

test("asset refresh ignores a slow previous asset and isolates cached breakdowns by user", async () => {
  const {refresh, pending, state, rendered, status, user} = assetFixture();
  refresh.openAsset();
  assert.deepEqual(pending.map(call => call.url), ["/tasks", "/executions", "/breakdowns"]);
  const old = pending.splice(0);
  state.currentAssetSerial = "B";
  refresh.openAsset();
  pending.forEach(call => call.finish("new"));
  await settle();
  old.forEach(call => call.finish("old"));
  await settle();
  assert.deepEqual(rendered, [["B", "new"]]);
  assert.equal(refresh.cachedBreakdowns()[0].title, "new");
  assert.equal(status.textContent, "");
  user.cmmsTechnicianId = "2";
  assert.equal(refresh.cachedBreakdowns(), null);
});

test("Asset View merges only the selected history into a recent full snapshot", async () => {
  const {refresh, pending, state, browser, user} = assetFixture();
  let now = 100;
  browser.Date = class extends Date { static now() { return now; } };
  const row = (id, serial_number, day) => ({id, serial_number, executed_at:"2026-01-0"+day+"T10:00:00Z"});
  const original = [row(3,"B",5), row(2,"A",4), row(1,"B",1)];
  state.assetsData = [{id:15,serial_number:" A "}, {id:16,serial_number:"B"}];
  const full = refresh.snapshot(["executions"], undefined, () => true);
  pending.shift().finish(original);
  await full;
  async function open(path, rows) {
    refresh.openAsset();
    assert.deepEqual(pending.map(r=>r.url), ["/tasks",path,"/breakdowns"]);
    pending.splice(0).forEach(call=>call.finish(call.url===path ? rows : "new"));
    await settle();
  }
  assert.equal(refresh.recentExecutions(),original);
  assert.equal(refresh.recentExecutions(now),null);
  user.cmmsTechnicianId = "2";
  assert.equal(refresh.recentExecutions(),null);
  user.cmmsTechnicianId = "1";
  now += 90000;
  assert.equal(refresh.recentExecutions(),null);
  await open("/executions?assetId=15", [row(5,"A",6),row(4,"A",2)]);
  assert.deepEqual(Array.from(state.executionsData, r=>r.id), [5,3,4,1]);
  assert.equal(original.length,3);
  assert.equal(state.executionsData[1], original[0]);
  await open("/executions?assetId=15", []);
  assert.deepEqual(Array.from(state.executionsData, r=>r.id), [3,1]);
  now += 30001;
  await open("/executions", original);
  state.assetsData.push({id:17,serial_number:"A"});
  await open("/executions", original);
  state.assetsData.pop();
  user.cmmsTechnicianId = "2";
  await open("/executions", original);
  refresh.openAsset();
  const newer = state.executionsData = [row(6,"B",7)];
  pending.splice(0).forEach(call=>call.finish([]));
  await settle();
  assert.equal(state.executionsData, newer);
  await open("/executions", original);
});

test("no overlapping reads, stale tab responses or timers after logout", async () => {
  const f = fixture();
  f.sync();
  f.sync();
  f.expectTimers(90000);
  f.tick();
  f.expectTimers();
  f.switchTo({key: "breakdowns", seconds: 90});
  assert.equal(f.calls[0].valid(), false);
  f.calls[0].resolve();
  await settle();
  f.expectTimers(90000);
  f.tick();
  assert.equal(f.calls[1].target.key, "breakdowns");
  f.switchTo(null);
  assert.ok(f.calls[1].signal.aborted);
  f.calls[1].resolve();
  await settle();
  f.expectTimers();
});

test("resume only when visible and online, defer while editing", async () => {
  const f = fixture();
  f.sync(true);
  f.hide(true);
  assert.equal(f.calls[0].valid(), false);
  f.online(false);
  f.hide(false);
  f.expectTimers();
  assert.equal(f.calls.length, 1);
  f.online(true);
  assert.equal(f.calls.length, 2);
  f.edit(true);
  assert.equal(f.calls[1].valid(), false);
  f.calls.forEach(call => call.resolve());
  await settle();
  f.tick();
  f.expectTimers(5000);
  assert.equal(f.calls.length, 2);
  f.edit(false);
  f.tick();
  assert.equal(f.calls.length, 3);
  f.calls[2].resolve();
  await settle();
  f.expectTimers(90000);
});
