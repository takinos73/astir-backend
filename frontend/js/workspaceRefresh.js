// Shared by Dark and Modern. Only poll the foreground view and the ticket badge.
window.workspaceRefresh = (() => {
  const seconds = new Map([
    ["management", 90], ["dashboard", 90], ["assets", 120], ["assetView", 120],
    ["tasks", 90], ["breakdowns", 90], ["maintenance-reports", 60], ["reporting", 60]
  ]);
  const team = ["admin", "planner", "technician"];
  const el = id => document.getElementById(id);
  const visible = node => node && node.getClientRects().length > 0;
  function session() {
    const role = window.currentUserRole;
    const id = localStorage.getItem("cmmsTechnicianId");
    if (!id || !role || role !== normalizeTechnicianRole(localStorage.getItem("cmmsRole")) ||
        !document.body.classList.contains("cmms-authenticated")) return null;
    return role + "/" + id;
  }

  // Only reuse breakdowns from the current signed-in workspace.
  let breakdownOwner;
  let openingAsset = false;
  function cachedBreakdowns() {
    return breakdownOwner && breakdownOwner === session() ? state.breakdownsData : null;
  }

  function openAsset() {
    openingAsset = true;
    el("assetRefreshStatus").textContent = navigator.onLine ? "Refresh pending" : "Offline";
    // Reuse the polling channel so switching assets cancels the previous read.
    screen(true);
  }

  function context() {
    const user = session();
    if (!user) return null;
    const role = window.currentUserRole;
    const asset = team.includes(role) && visible(el("assetViewOverlay"));
    const name = asset ? "assetView" : document.querySelector(".main-tab.active")?.dataset.tab;
    if (!seconds.has(name) || (!asset && !visible(el("tab-" + name)))) return null;
    if (role === "manager" && name !== "management") return null;
    if (role === "shift_foreman" && name !== "reporting") return null;
    if (!team.includes(role) && role !== "manager" && role !== "shift_foreman") return null;
    const serial = asset ? state.currentAssetSerial : "";
    return { name, serial, key: user + "/" + name + "/" + serial, seconds: seconds.get(name) };
  }

  function blocked({name}) {
    if (document.querySelector("dialog[open], .flatpickr-calendar.open, #assetDropdownMenu.open")) return true;
    if (name === "assetView" && (state.assetSelectedTaskIds?.size || el("assetOverviewFilter"))) return true;
    if (name === "tasks" && document.querySelector('.task-pack-row-toggle[aria-expanded="true"]')) return true;
    return [...document.querySelectorAll(".modal-overlay, .management-widget-picker-overlay, .asset-card-menu")]
      .some(node => {
        if (node.id === "assetViewOverlay") return false;
        // These read-only views can remain underneath an opened asset.
        if (name === "assetView" && ["dailyBriefOverlay", "analyticsOverlay"].includes(node.id)) return false;
        return visible(node);
      });
  }

  // Only patch an intact, recent, full snapshot from this session. A scoped
  // refresh must never extend the freshness of the other assets.
  let historySnapshot;
  // Preview only. The history dialog always revalidates before actions or printing.
  function recentExecutions(after = 0) {
    const owner = session();
    if (!owner || historySnapshot?.owner !== owner || historySnapshot.rows !== state.executionsData ||
        historySnapshot.at <= after || Date.now() - historySnapshot.at >= 60000) return null;
    return historySnapshot.rows;
  }
  const serialOf = row => String(row.serial_number || "").trim();
  function historyScope(serial) {
    if (!openingAsset || !serial || !historySnapshot ||
        historySnapshot.rows !== state.executionsData || historySnapshot.owner !== session() ||
        Date.now() - historySnapshot.at >= seconds.get("assetView") * 1000) return null;
    const matches = (state.assetsData || []).filter(row => serialOf(row) === serial);
    const id = Number(matches[0]?.id);
    return matches.length === 1 && Number.isSafeInteger(id) && id > 0
      ? {id, serial, snapshot:historySnapshot} : null;
  }

  async function assetHistory(scope, before, signal) {
    const rows = await readArray(API + "/executions?assetId=" + scope.id, signal);
    // A changed serial or a server still on the old API requires a full read.
    if (rows.some(row => serialOf(row) !== scope.serial)) {
      return readArray(API + "/executions", signal);
    }
    const ids = new Set(rows.map(row => String(row.id)));
    // Both streams are newest first. Merge without sorting the plant history
    // or mutating the old snapshot while other requests are still in flight.
    const merged = [];
    let i = 0;
    const times = rows.map(row => Date.parse(row.executed_at));
    for (const row of before) {
      if (serialOf(row) === scope.serial || ids.has(String(row.id))) continue;
      if (i < rows.length) {
        const time = Date.parse(row.executed_at);
        while (i < rows.length && times[i] > time) merged.push(rows[i++]);
      }
      merged.push(row);
    }
    return merged.concat(rows.slice(i));
  }

  // Stage all reads before replacing any cached arrays. Late responses must
  // not overwrite newer local updates, another asset, or another session.
  async function snapshot(keys, signal, valid, scope = null) {
    const before = keys.map(key => state[key + "Data"]);
    const assets = state.assetsData;
    const values = await Promise.all(keys.map((key,i) => scope && key === "executions"
      ? assetHistory(scope, before[i], signal)
      : readArray(API + "/" + key, signal)));
    if (scope && (assets !== state.assetsData || historySnapshot !== scope.snapshot)) return false;
    if (!valid() || keys.some((key, i) => before[i] !== state[key + "Data"])) return false;
    keys.forEach((key, i) => { state[key + "Data"] = values[i]; });
    if (keys.includes("executions")) {
      historySnapshot = {rows:state.executionsData, owner:session(), at:scope ? historySnapshot.at : Date.now()};
    }
    return true;
  }

  async function readArray(url, signal) {
    const response = await fetch(url, { signal, cache: "no-store" });
    if (!response.ok) throw Error("HTTP " + response.status);
    const data = await response.json();
    if (!Array.isArray(data)) throw Error("Invalid list response");
    return data;
  }

  function rememberScroll(panel) {
    const positions = [...panel.querySelectorAll("div, section, tbody")].filter(node => node.scrollTop || node.scrollLeft)
      .map(node => [node, node.scrollTop, node.scrollLeft]);
    return () => {
      for (const [node, top, left] of positions) {
        if (node.isConnected) { node.scrollTop = top; node.scrollLeft = left; }
      }
    };
  }

  async function read({name, serial}, signal, valid) {
    if (name === "management") return loadManagementDashboardData(valid);
    const panel = el(name === "assetView" ? "assetViewOverlay" : "tab-" + name);
    if (name === "reporting") return loadProductionReports({ signal, valid });
    if (name === "maintenance-reports") return loadMaintenanceReportsQueue({ signal, valid });
    if (name === "breakdowns") {
      const previous = breakdownsData;
      const previousSM = scheduledMaintenanceData;
      const [bd, sm] = await Promise.all([
        readArray("/breakdowns", signal), readArray("/scheduled-maintenance", signal)
      ]);
      if (!valid() || previous !== breakdownsData || previousSM !== scheduledMaintenanceData) return;
      const restore = rememberScroll(panel);
      breakdownsData = bd;
      state.breakdownsData = bd;
      breakdownOwner = session();
      scheduledMaintenanceData = sm;
      populateBreakdownLineFilter();
      applyBreakdownFilters();
      restore();
      return;
    }
    if (name === "tasks") {
      if (!state.assetsData?.length && !await snapshot(["assets"], signal, valid)) return;
      return loadTasks({signal, valid});
    }
    if (name === "assetView") {
      const tab = document.querySelector(".asset-tab.active")?.dataset.tab;
      if (!openingAsset && tab === "breakdowns") return loadAssetIncidents({signal, valid});
      const status = el("assetRefreshStatus");
      status.textContent = "Updating...";
      const keys = ["tasks", "executions", "breakdowns"];
      if (!openingAsset || !assetIncidentsCurrentId()) keys.push("assets");
      try {
        if (!await snapshot(keys, signal, valid, historyScope(serial))) {
          if (!signal.aborted) status.textContent = "Refresh pending";
          return;
        }
        breakdownOwner = session();
        const restore = rememberScroll(panel);
        renderRefreshedAsset(serial, state.breakdownsData, true);
        restore();
        openingAsset = false;
        status.textContent = "";
      } catch (error) {
        if (valid()) status.textContent = "Update failed";
        throw error;
      }
      return;
    }
    try {
      if (!await snapshot(["assets", "tasks", "executions"], signal, valid)) return;
    } catch (error) {
      // Keep the register accessible on initial login even if history is unavailable.
      if (!valid() || name !== "assets" || state.assetsData?.length) throw error;
      console.warn("Loading asset register without task history", error);
      if (!await snapshot(["assets"], signal, valid)) return;
    }
    const restore = rememberScroll(panel);
    if (name === "dashboard") renderAssetDashboard();
    else {
      populateAssetLineFilter();
      renderAssetsCards();
    }
    restore();
  }

  const screen = createDataRefresh({context, blocked, read});
  const badge = createDataRefresh({
    context() {
      const key = session();
      return key && team.includes(window.currentUserRole) ? {key, seconds: 60} : null;
    },
    read: (_, signal, valid) => loadMaintenanceReportsBadge({signal, valid})
  });
  function syncSession() {
    if (historySnapshot?.owner !== session()) historySnapshot = null;
    if (breakdownOwner !== session()) {
      state.breakdownsData = null;
      breakdownOwner = null;
    }
    screen();
    badge(true);
  }
  window.addEventListener("storage", event => {
    if ([null, "cmmsRole", "cmmsTechnicianId"].includes(event.key)) syncSession();
  });
  new MutationObserver(syncSession).observe(document.body, {
    attributes: true, attributeFilter: ["data-role"]
  });
  new MutationObserver(() => screen()).observe(el("assetViewOverlay"), {
    attributes: true, attributeFilter: ["style"]
  });
  return {screen, snapshot, session, readArray, openAsset, cachedBreakdowns, recentExecutions};
})();
