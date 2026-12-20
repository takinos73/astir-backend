// Presentation only. Role and session management remain in features/auth.js.
(() => {
  const control = document.getElementById("incidentAppearance");
  const choice = document.getElementById("incidentThemeChoice");
  const theme = document.getElementById("incidentTheme");
  const rows = document.getElementById("breakdownsTableBody");
  const initials = document.getElementById("userInitials");
  if (!control || !choice || !theme || !rows) return;

  const workspaceRoles = ["admin", "planner", "technician"];
  function appearancePreferenceKey() {
    const role = document.body.dataset.role;
    if (![...workspaceRoles, "shift_foreman", "manager"].includes(role) || window.currentUserRole !== role ||
        !document.body.classList.contains("cmms-authenticated")) return null;

    const id = localStorage.getItem("cmmsTechnicianId");
    if (!id || localStorage.getItem("cmmsRole") !== role) return null;
    if (role === "shift_foreman") return "astir.reporting.theme." + id;
    if (role === "manager") return "astir.management.theme." + id;
    if (role === "planner" || role === "technician") return "astir." + role + ".theme." + id;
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

  // The SM renderer replaces its task list after every load. Reuse its live
  // controls, including their listeners, disabled states and role checks.
  function scheduledMaintenancePresentation() {
    const overlay = document.getElementById("scheduledMaintenanceDetailOverlay");
    const modal = document.getElementById("scheduledMaintenanceDetailModal");
    const tasks = document.getElementById("sm-maintenance-tasks");
    const summary = document.getElementById("sm-task-summary");
    const status = document.getElementById("sm-detail-status");
    if (!overlay || !modal || !tasks || !summary || !status) return () => {};

    const footer = document.createElement("div");
    footer.className = "sm-modern-footer";
    const progress = document.createElement("div");
    progress.className = "sm-modern-progress";
    const meter = document.createElement("progress");
    meter.setAttribute("aria-label", "Completed maintenance tasks");
    const caption = document.createElement("span");
    progress.append(meter, caption);
    const positions = new Map();
    let enabled = false;

    function reset() {
      for (const [button, marker] of positions) marker.replaceWith(button);
      positions.clear();
      footer.remove();
      progress.remove();
      delete status.dataset.uiStatus;
      for (const fold of tasks.querySelectorAll(".sm-modern-task")) {
        fold.replaceWith(...Array.from(fold.children).slice(1));
      }
    }

    function render() {
      reset();
      if (!enabled || overlay.style.display === "none") return;
      const cards = tasks.querySelectorAll(".restoration-task-item");
      // The list contains plain text during loading and on error.
      if (!cards.length && !tasks.querySelector(".breakdown-empty-state")) return;
      status.dataset.uiStatus = status.textContent.trim().toUpperCase();
      for (const id of ["printSmBtn", "editSmDetailsBtn", "startSmBtn", "closeSmBtn"]) {
        const button = modal.querySelector("#" + id);
        if (!button) continue;
        const marker = document.createComment(id);
        positions.set(button, marker);
        button.before(marker);
        footer.append(button);
      }
      modal.append(footer);
      if (!cards.length) return;

      const done = tasks.querySelectorAll(".restoration-task-done").length;
      meter.max = cards.length;
      meter.value = done;
      caption.textContent = done + " of " + cards.length + " completed";
      summary.after(progress);

      cards.forEach((card, index) => {
        const meta = card.querySelector(".task-meta");
        if (!meta) return;
        const fold = document.createElement("details");
        fold.className = "sm-modern-task";
        const label = document.createElement("summary");
        label.textContent = "Task details";
        fold.append(label);
        // Keep the original task title clickable and its status in view.
        while (meta.nextElementSibling) fold.append(meta.nextElementSibling);
        fold.open = index === 0;
        card.append(fold);
      });
    }

    const updates = new MutationObserver(() => {
      if (overlay.style.display !== "none") modal.scrollTop = 0;
      render();
    });
    return modern => {
      if (modern === enabled) return;
      enabled = modern;
      if (enabled) {
        updates.observe(overlay, { attributes: true, attributeFilter: ["style"] });
        updates.observe(tasks, { childList: true });
      } else {
        updates.disconnect();
      }
      render();
    };
  }

  const setScheduledMaintenanceTheme = scheduledMaintenancePresentation();

  // Both single and bulk completion reuse this dialog. Observe its opening
  // without replacing any inputs or changing the completion handlers.
  function completionPresentation() {
    const overlay = document.getElementById("modalOverlay");
    const title = overlay?.querySelector(".modal-box > h3");
    if (!title) return () => {};

    const summary = document.createElement("section");
    summary.className = "completion-summary";
    const badge = document.createElement("span");
    const name = document.createElement("strong");
    const context = document.createElement("small");
    summary.append(badge, name, context);

    function render() {
      summary.remove();
      if (overlay.style.display !== "flex") return;
      if (state.bulkDoneMode) {
        summary.dataset.kind = "bulk";
        badge.textContent = "Bulk";
        name.textContent = "Επιλεγμένες εργασίες · " + state.assetSelectedTaskIds.size;
        context.textContent = "Κάθε εργασία διατηρεί τη δική της εκτιμώμενη διάρκεια.";
      } else {
        const matches = t => Number(t.id) === Number(state.pendingTaskId);
        const task = state.tasksData.find(matches) || currentBreakdownTasks.find(matches);
        if (!task) return;
        const bd = Number(task.breakdown_id);
        const sm = Number(task.scheduled_maintenance_id);
        const parent = bd > 0 && bd === Number(currentBreakdown?.id) ? currentBreakdown
          : sm > 0 && sm === Number(currentScheduledMaintenance?.id) ? currentScheduledMaintenance : null;
        const kind = bd > 0 ? "bd" : sm > 0 ? "sm" : isPreventive(task) ? "pp"
          : isPlannedManual(task) ? "planned" : "other";
        summary.dataset.kind = kind;
        badge.textContent = bd > 0 ? "BD-" + String(bd).padStart(5, "0")
          : sm > 0 ? "SM-" + String(sm).padStart(5, "0")
          : kind === "pp" ? "Preventive" : kind === "planned" ? "Planned" : "Task";
        name.textContent = task.task || "Task #" + task.id;
        const serial = task.serial_number || parent?.asset_serial;
        context.textContent = [
          task.machine_name || parent?.asset_model, serial && "SN: " + serial,
          task.section, task.unit
        ].filter(Boolean).join(" · ");
      }
      title.after(summary);
    }

    const observer = new MutationObserver(render);
    return enabled => {
      observer.disconnect();
      if (!enabled) return summary.remove();
      observer.observe(overlay, { attributes: true, attributeFilter: ["style"] });
      render();
    };
  }

  const setCompletionTheme = completionPresentation();

  function syncTheme() {
    let modern = false;
    try {
      activeKey = appearancePreferenceKey();
      modern = !!activeKey && localStorage.getItem(activeKey) === "modern";
    } catch {
      activeKey = null;
    }

    control.hidden = !activeKey;
    choice.value = modern ? "modern" : "classic";
    document.body.dataset.reportTheme = modern && window.currentUserRole !== "manager" ? "modern" : "classic";
    document.body.dataset.managementTheme = modern && window.currentUserRole !== "shift_foreman" ? "modern" : "classic";
    // Manager and Shift Foreman keep their single-panel themes.
    modern = modern && workspaceRoles.includes(window.currentUserRole);
    document.body.dataset.workspaceTheme = modern ? "modern" : "classic";
    theme.disabled = !modern;
    setBreakdownTheme(modern);
    setScheduledMaintenanceTheme(modern);
    setCompletionTheme(modern);
    if (typeof assetRegister !== "undefined") assetRegister?.setTheme(modern);
    window.syncTechnicianAppearance?.(modern);
    window.syncAuditReportAppearance?.(modern);
    window.syncLibraryAppearance?.();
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
      if (activeKey && activeKey === appearancePreferenceKey()) {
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
