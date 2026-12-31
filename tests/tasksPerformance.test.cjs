// Offline browser benchmark. Timings cover JS and DOM updates, not network or paint.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
const read = file => fs.readFileSync(path.join(__dirname, "../frontend", file), "utf8");

async function run(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.setOfflineMode(true);
  await page.setContent(read("index_v2.html").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ""));
  await page.addStyleTag({content: read("css/unifiedTasks.css")});
  for (const file of ["core/state", "core/utils", "formatters", "features/tasks", "features/unifiedTasks"]) {
    await page.addScriptTag({content: read("js/" + file + ".js")});
  }
  const result = await page.evaluate(async () => {
    const get = id => document.getElementById(id);
    const tab = get("tab-tasks");
    for (let n = tab; n; n = n.parentElement) {
      n.hidden = false;
      n.style.display = "block";
    }
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const stats = () => Array.from(get("ux-stats").querySelectorAll("b"), el => el.textContent);
    const sample = Array.from({length: 1000}, (_, i) => ({
      id: i + 1, asset_id: i % 50 + 1, machine_name: "Model" + i % 50,
      serial_number: "SN" + i % 50, line_code: "L" + i % 6, section: "Motor", unit: "Shaft",
      duration_min: 10, due_date: "2001-01-01", status: "Planned", is_planned: true, frequency_hours: 120
    }));
    let rows = sample, batch = 1, loads = 0, legacy = 0;
    window.API = "";
    window.formatDate = String;
    window.hasRole = () => true;
    window.loadCompletedKpi = async () => {
      await Promise.resolve();
      get("kpiDone").textContent = "999";
    };
    window.fetch = async url => ({ok:true, json:async () => url.endsWith("/tasks")
      ? rows.map(t => ({...t, task:"Batch" + batch + " Job" + t.id})) : {visits:[]}});
    state.activeAssetFilter = state.activeDateFilter = "all";
    const options = {role:"admin", active:() => true, unifiedDefault:true,
      load:async () => { loads++; return {rows:[], completed:1}; }};
    const ui = mountUnifiedTasks(options);
    await settle();
    new MutationObserver(() => legacy++).observe(get("tasksTable"), {subtree:true, childList:true});
    const times = [];
    for (; batch <= 35; batch++) {
      const start = performance.now();
      await loadTasks({valid:() => true});
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      if (batch > 5) times.push(performance.now() - start);
      if (!get("unified-tasks").textContent.includes("Batch" + batch + " ")) throw Error("Stale list");
    }
    times.sort((a,b) => a-b);
    const summary = {median:times[14], p95:times[28], stats:stats(), loads, legacy};
    get("ux-search").value = "Job1000";
    get("ux-search").dispatchEvent(new Event("input"));
    await get("ux-refresh").onclick();
    await settle();
    summary.filtered = stats()[0];
    summary.manualLoads = loads - summary.loads;
    const first = get("ux-stats").firstElementChild;
    get("kpiDone").textContent = "1001";
    await settle();
    summary.kpiOnly = first === get("ux-stats").firstElementChild && stats()[3] === "1002";
    get("ux-reset").click();
    rows = [];
    await loadTasks({valid:() => true});
    await settle();
    summary.empty = stats()[0];
    ui.dispose();
    rows = sample;
    const preview = mountUnifiedTasks({...options, unifiedDefault:false});
    tab.querySelector(".ux-switch").click();
    await settle();
    await loadTasks({valid:() => true});
    await settle();
    summary.preview = stats()[0];
    tab.querySelector(".ux-switch").click();
    summary.fallback = get("tasksTable").rows.length;
    preview.dispose();
    return summary;
  });
  console.log(result);
  assert.deepEqual(errors, []);
  assert.deepEqual(result.stats, ["1000", "1000", "0", "1000"]);
  assert.equal(result.legacy, 0);
  assert.equal(result.loads, 36);
  assert.equal(result.filtered, "1");
  assert.equal(result.manualLoads, 1);
  assert.equal(result.kpiOnly, true);
  assert.equal(result.empty, "0");
  assert.equal(result.preview, "1000");
  assert(result.fallback > 1);
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless:true, args:["--disable-background-networking", "--disable-sync", "--no-first-run"]
  });
  try { await run(browser); } finally { await browser.close(); }
})();
