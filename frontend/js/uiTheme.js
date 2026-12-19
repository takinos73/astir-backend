// Presentation only. Role and session management remain in features/auth.js.
(() => {
  const control = document.getElementById("incidentAppearance");
  const choice = document.getElementById("incidentThemeChoice");
  const theme = document.getElementById("incidentTheme");
  const rows = document.getElementById("breakdownsTableBody");
  const initials = document.getElementById("userInitials");
  if (!control || !choice || !theme || !rows) return;

  function adminPreferenceKey() {
    if (window.currentUserRole !== "admin" ||
        !document.body.matches(".cmms-authenticated[data-role='admin']")) return null;

    const id = localStorage.getItem("cmmsTechnicianId");
    if (!id || localStorage.getItem("cmmsRole") !== "admin") return null;
    return "astir.incidents.theme." + id;
  }

  function userInitials() {
    const name = document.getElementById("loggedTechnicianName")?.textContent || "";
    const parts = name.match(/\p{L}+/gu) || [];
    if (!parts.length) return "A";
    const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
    return (parts[0][0] + last).toUpperCase();
  }

  // Scheduled maintenance rows render a text label without a status class.
  function styleScheduledBadges() {
    rows.querySelectorAll(".sm-incident-row .breakdown-status").forEach(badge => {
      badge.dataset.uiStatus = badge.textContent.trim().toUpperCase().replace(/\s+/g, "_");
    });
  }

  const badges = new MutationObserver(styleScheduledBadges);
  let activeKey = null;

  // The compact BD workspace is assembled on first open. Its two panels
  // refresh independently, including while the detail dialog is visible.
  function breakdownPresentation() {
    const overlay = document.getElementById("breakdownDetailOverlay");
    const modal = document.getElementById("breakdownDetailModal");
    const machine = document.getElementById("breakdownMachineStateContainer");
    const tasks = document.getElementById("bd-restoration-tasks");
    if (!overlay || !modal || !machine || !tasks) return () => {};

    const originalFolds = new Map();
    const rail = document.createElement("div");
    rail.className = "bd-state-rail";
    rail.setAttribute("aria-hidden", "true");
    const service = document.createElement("div");
    service.className = "bd-service-metric";
    let enabled = false;
    let visible = false;

    function expand(fold) {
      if (!fold || originalFolds.has(fold)) return;
      originalFolds.set(fold, fold.open);
      fold.open = true;
    }

    function refreshState() {
      if (!visible) return;
      for (const fold of originalFolds.keys()) {
        if (!modal.contains(fold)) originalFolds.delete(fold);
      }
      expand(machine.querySelector(".bd-fold"));
      rail.remove();
      rail.replaceChildren();
      // History is already chronological. Keep zero-length intervals in the
      // text history, and use raw seconds rather than rounded text for widths.
      for (const row of machine.querySelectorAll(".machine-state-history-row")) {
        const seconds = Number(row.dataset.seconds);
        if (!Number.isFinite(seconds) || seconds <= 0) continue;
        const segment = document.createElement("span");
        segment.dataset.state = row.dataset.state;
        segment.style.flexGrow = seconds;
        rail.append(segment);
      }
      if (rail.childElementCount) machine.querySelector(".machine-state-history")?.before(rail);
    }

    function refreshService() {
      if (!visible) return;
      service.remove();
      const summary = tasks.querySelector(".restoration-service-summary");
      const grid = modal.querySelector(".breakdown-downtime-grid");
      if (!summary || !grid) return;
      // Reuse the formatted total, without recomputing or moving task controls.
      const label = summary.querySelector(".restoration-service-summary-label");
      const value = summary.querySelector(".restoration-service-summary-value");
      if (!label || !value) return;
      service.replaceChildren(label.cloneNode(true), value.cloneNode(true));
      grid.append(service);
    }

    const stateUpdates = new MutationObserver(refreshState);
    const taskUpdates = new MutationObserver(refreshService);
    function updateVisibility() {
      const next = enabled && overlay.style.display !== "none" && !!modal.dataset.compact;
      if (next === visible) return;
      visible = next;
      if (visible) {
        modal.scrollTop = 0;
        modal.querySelectorAll(":scope > .bd-fold").forEach(expand);
        refreshState();
        refreshService();
        stateUpdates.observe(machine, { childList: true });
        taskUpdates.observe(tasks, { childList: true });
      } else {
        stateUpdates.disconnect();
        taskUpdates.disconnect();
        rail.remove();
        service.remove();
        originalFolds.forEach((open, fold) => { fold.open = open; });
        originalFolds.clear();
      }
    }
    const visibility = new MutationObserver(updateVisibility);
    return modern => {
      if (modern === enabled) return;
      enabled = modern;
      if (modern) visibility.observe(overlay, { attributes: true, attributeFilter: ["style"] });
      else visibility.disconnect();
      updateVisibility();
    };
  }

  const setBreakdownTheme = breakdownPresentation();

  function syncTheme() {
    let modern = false;
    try {
      activeKey = adminPreferenceKey();
      modern = !!activeKey && localStorage.getItem(activeKey) === "modern";
    } catch {
      activeKey = null;
    }

    control.hidden = !activeKey;
    choice.value = modern ? "modern" : "classic";
    theme.disabled = !modern;
    setBreakdownTheme(modern);
    if (initials) initials.textContent = modern ? userInitials() : "";
    badges.disconnect();
    if (modern) {
      styleScheduledBadges();
      badges.observe(rows, { childList: true, subtree: true, characterData: true });
    } else {
      rows.querySelectorAll("[data-ui-status]").forEach(badge => delete badge.dataset.uiStatus);
    }
  }

  choice.addEventListener("change", () => {
    try {
      if (activeKey && activeKey === adminPreferenceKey()) {
        if (choice.value === "modern") localStorage.setItem(activeKey, "modern");
        else localStorage.removeItem(activeKey);
      }
    } finally {
      syncTheme();
    }
  });

  // Login and logout update the body role. Other tabs can change shared storage.
  new MutationObserver(syncTheme).observe(document.body, {
    attributes: true, attributeFilter: ["data-role", "class"]
  });
  window.addEventListener("storage", event => {
    if ([null, "cmmsRole", "cmmsTechnicianId", activeKey].includes(event.key)) syncTheme();
  });
  window.addEventListener("pageshow", syncTheme);
  syncTheme();
})();
