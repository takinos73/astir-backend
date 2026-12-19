// Presentation only. Role and session management remain in features/auth.js.
(() => {
  const control = document.getElementById("incidentAppearance");
  const choice = document.getElementById("incidentThemeChoice");
  const theme = document.getElementById("incidentTheme");
  const rows = document.getElementById("breakdownsTableBody");
  if (!control || !choice || !theme || !rows) return;

  function adminPreferenceKey() {
    if (window.currentUserRole !== "admin" ||
        !document.body.matches(".cmms-authenticated[data-role='admin']")) return null;

    const id = localStorage.getItem("cmmsTechnicianId");
    if (!id || localStorage.getItem("cmmsRole") !== "admin") return null;
    return "astir.incidents.theme." + id;
  }

  // Scheduled maintenance rows render a text label without a status class.
  function styleScheduledBadges() {
    rows.querySelectorAll(".sm-incident-row .breakdown-status").forEach(badge => {
      badge.dataset.uiStatus = badge.textContent.trim().toUpperCase().replace(/\s+/g, "_");
    });
  }

  const badges = new MutationObserver(styleScheduledBadges);
  let activeKey = null;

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
