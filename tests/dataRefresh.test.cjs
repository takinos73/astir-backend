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
