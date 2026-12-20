/* =====================================================
   ASSETS INDEX / ASSET MANAGEMENT
===================================================== */

// Keep the register controls separate from the shared Asset View and its actions.
const assetRegister = (() => {
  const panel = document.getElementById("tab-assets");
  const grid = document.getElementById("assetsCardsView");
  const toolbar = panel?.querySelector(".filter-group");
  const line = document.getElementById("assetLineFilter");
  if (!toolbar || !line || !grid) return null;

  const paths = {
    all:'M3 8l9-5 9 5v9l-9 5-9-5z M3 8l9 5 9-5M12 13v9M8 5l9 5',
    active:'M2 12h5l3-9 4 18 3-9h5',idle:'M8 5v14M16 5v14',
    late:'M12 3L2 21h20L12 3z M12 9v5M12 17v.2',
    search:'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
    line:'M3 20V9l6 4V9l6 4V4h5v16zM7 17h1m4 0h1m4 0h1',
    arrow:'M4 12h16m-6-6 6 6-6 6'
  };
  const icon = (k, n = 16) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`
  const doors = Array.from({ length: 5 }, (_, j) => `<rect x="${19+17*j}" y="29" width="14" height="22" rx="1"/><path d="M${22+17*j} 34h8m-8 4h8m-8 4h8"/>`).join('')
  const models = [
  `<path d="M15 25h92v30H15zM36 25V15h35v10M48 15V4h8v11M8 49H2v-7h13m92 0h11v7h-11"/>${doors}`,
    '<path d="M15 53V26h14v-9h57v36M24 28h55v21H24zM51 28v21M39 17V6h26v11M47 6V3h10v3M86 34h29v9H86M92 44v11m17-11v11M8 40h16M8 45h16"/><rect x="89" y="12" width="17" height="18" rx="2"/><path d="M92 15h11v7H92zM92 26h3m4 0h3m-17 1h4M30 33h14v11H30zm28 0h14v11H58z"/>',
    '<path d="M9 34h98v18H9zM3 52h113v5H3zM28 34V17h46v17M35 17V8h32v9m-29 5h24m-24 5h24M85 34V12h18v22m-14-17h10v6H89z"/><circle cx="23" cy="43" r="6"/><circle cx="49" cy="43" r="6"/><circle cx="75" cy="43" r="6"/><path d="M86 40h16m-16 5h16"/>']

  function drawing(model) {
    // Illustrative equipment families, not model-specific engineering drawings.
    const text = String(model || "").toUpperCase();
    const i = /\bOVEN\b/.test(text) ? 0 : /\bPMC[ -]?\d/.test(text) ? 1
      : /\bPTC[ -]?\d|\bVARNISH\b/.test(text) ? 2 : 3;
    return `<svg class="drawing" viewBox="0 0 120 68" aria-hidden="true"><g fill="#e1edfa" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${models[i] || '<path d="M15 54V26l27 12V24l26 14V25l18 9V10h14v44zM25 46h10m9 0h10m9 0h10M86 17h14"/>'}<path d="M20 55v6m76-6v6M6 62h108"/></g></svg>`
  }

  const modes = [
    ["All assets", "all", () => true],
    ["Active", "active", row => !row.idle],
    ["Idle", "idle", row => row.idle],
    ["With overdue", "late", row => row.overdue > 0]
  ];
  const metrics = document.createElement("div");
  metrics.className = "register-metrics";
  metrics.innerHTML = modes.map(([label, key]) =>
    `<button type="button" class="metric-${key}">${icon(key, 21)} ${label}<strong></strong></button>`
  ).join("");
  const tools = document.createElement("div");
  tools.className = "register-tools";
  tools.innerHTML = `<label>${icon("search")}<input type="search" aria-label="Search assets"
    placeholder="Search model, serial number, line…"></label>
    <select aria-label="Sort assets"><option>Line / Model</option><option>Overdue first</option>
    <option>Next 30 days · Hours ↓</option></select>`;
  const search = tools.querySelector("input");
  const sort = tools.querySelector("select");
  const caption = document.createElement("div");
  caption.className = "register-caption";
  caption.innerHTML = '<span aria-live="polite"></span><button type="button">Clear filters</button>';
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.textContent = "No matching assets";
  let mode = 0;
  let rows = [];
  const pendingPhotos = new Set();
  let activePhotos = 0;
  let photoObserver;

  function begin() {
    rows = [];
    photoObserver?.disconnect();
    pendingPhotos.clear();
  }

  async function showPhoto(card) {
    const sketch = card.querySelector(".drawing");
    const photo = await loadEffectiveAssetPhoto(card.dataset.assetId);
    if (!photo.hasPhoto || !photo.url || !card.isConnected) return;
    const image = new Image();
    image.className = "drawing register-photo";
    image.alt = "";
    image.src = photo.url;
    await image.decode();
    sketch.replaceWith(image);
  }

  function loadVisiblePhotos() {
    for (const card of pendingPhotos) {
      if (activePhotos >= 3) break;
      pendingPhotos.delete(card);
      if (!card.isConnected) continue;
      photoObserver.unobserve(card);
      activePhotos++;
      showPhoto(card)
        .catch(() => { /* Keep the sketch if the request or decoding fails. */ })
        .finally(() => {
          activePhotos--;
          loadVisiblePhotos();
        });
    }
  }

  function observePhoto(card) {
    if (!window.IntersectionObserver) return;
    photoObserver ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) pendingPhotos.add(entry.target);
        else pendingPhotos.delete(entry.target);
      }
      loadVisiblePhotos();
    });
    photoObserver.observe(card);
  }
  let enabled = false;

  function update() {
    if (!enabled) return;
    const query = search.value.trim().toLowerCase();
    const base = rows.filter(row => row.text.includes(query));
    modes.forEach(([, , test], i) => {
      const button = metrics.children[i];
      button.setAttribute("aria-pressed", String(mode === i));
      button.querySelector("strong").textContent = base.filter(test).length;
    });
    const visible = base.filter(modes[mode][2]);
    const peak = rows.reduce((max, row) => Math.max(max, row.hours), 0);
    visible.sort((a, b) => {
      if (sort.selectedIndex === 1) return b.overdue - a.overdue;
      if (sort.selectedIndex === 2) return b.hours - a.hours;
      return a.key.localeCompare(b.key, undefined, { numeric: true });
    });
    for (const { card, hours } of visible) {
      card.style.setProperty("--load", (peak ? hours / peak * 100 : 0) + "%");
      card.querySelector(".asset-card-menu").style.display = "none";
    }
    grid.replaceChildren(...(visible.length ? visible.map(row => row.card) : [empty]));
    caption.firstElementChild.textContent = visible.length + " / " + rows.length +
      " assets · " + (line.value === "all" ? "All Lines" : "Line " + line.value);
  }

  function reset() {
    mode = 0;
    search.value = "";
    sort.selectedIndex = 0;
  }
  Array.from(metrics.children).forEach((button, i) => {
    button.onclick = () => { mode = i; update(); };
  });
  search.oninput = sort.onchange = update;
  caption.querySelector("button").onclick = () => {
    reset();
    line.value = "all";
    renderAssetsCards();
  };

  function setTheme(modern) {
    if (enabled === modern) return;
    enabled = modern;
    if (typeof syncAssetOverviewTheme === "function") syncAssetOverviewTheme();
    reset();
    begin();
    if (enabled) {
      toolbar.before(metrics);
      line.after(tools);
      grid.before(caption);
    } else {
      metrics.remove();
      tools.remove();
      caption.remove();
    }
    if (grid.childElementCount) renderAssetsCards();
  }

  function add(card, asset, stats, activity) {
    if (!enabled) return;
    card.dataset.assetId = asset.id;
    card.querySelector(".asset-register-line").insertAdjacentHTML("afterbegin", icon("line"));
    card.querySelector(".asset-card-header").insertAdjacentHTML("beforeend", drawing(asset.model));
    observePhoto(card);
    card.querySelector(".asset-card-actions").insertAdjacentHTML("afterbegin",
      `<button type="button" class="register-view">Asset View ${icon("arrow")}</button>`);
    card.querySelector(".asset-card-preventive").title = "Hours relative to the busiest asset in the selected line filter";
    if (activity) card.querySelector(".activity").dataset.kind = activity.kind;
    rows.push({
      card, idle: !!asset.idle_since, overdue: stats.overdue,
      hours: Math.max(0, Number(stats.workloadHours30d) || 0),
      text: [asset.model, asset.serial_number, asset.line].join(" ").toLowerCase(),
      key: [asset.line, asset.model, asset.serial_number].join(" ")
    });
  }

  return { setTheme, add, update, drawing, get modern() { return enabled; },
    begin,
    visibleIds: () => enabled ? new Set(Array.from(grid.querySelectorAll(".asset-card"), card => card.dataset.assetId)) : null
  };
})();

assetRegister?.setTheme(window.currentUserRole === "admin" &&
  document.getElementById("incidentTheme")?.disabled === false);

/* Load assets data */
async function loadAssets() {
  try {
    const res = await fetch(`${API}/assets`);
    state.assetsData = await res.json(); // ✅ μόνο αυτό

    console.log("ASSETS SAMPLE:", state.assetsData[0]);

    populateAssetLineFilter();

    const sel = document.getElementById("assetLineFilter");
    if (sel) {
      sel.onchange = renderAssetsCards;
    }

    renderAssetsCards();
  } catch (err) {
    console.error("Failed to load assets", err);
  }
}

/* =====================
    RENDER ASSETS CARDS VIEW
===================== */

function renderAssetsCards() {
  const assetCardText = value => String(value == null || value === "" ? "—" : value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  
  // Hide legacy table completely
  const tableWrap = document.querySelector(".table-card.assets-scroll");
  if (tableWrap) tableWrap.style.display = "none";

  const wrap = document.getElementById("assetsCardsView");
  if (!wrap) return;

  wrap.style.display = "grid";

  const selectedLine =
    document.getElementById("assetLineFilter")?.value || "all";

  wrap.innerHTML = "";
  assetRegister?.begin();

  if (!Array.isArray(state.assetsData) || state.assetsData.length === 0) {
    wrap.innerHTML = `<div class="empty">No assets</div>`;
    assetRegister?.update();
    return;
  }

  const filteredAssets = state.assetsData.filter(a =>
    selectedLine === "all" || a.line === selectedLine
  );

  if (filteredAssets.length === 0) {
    wrap.innerHTML = `<div class="empty">No assets for this line</div>`;
    assetRegister?.update();
    return;
  }

  filteredAssets.forEach(a => {

  const isIdle = !!a.idle_since; // ✅ FIX

  const card = document.createElement("div");
  card.className = "asset-card";
  card.dataset.serial = a.serial_number || "";

  // Card click → open asset view
  card.addEventListener("click", () => {
    const serial = card.dataset.serial;
    if (!serial) return;
    openAssetViewBySerial(serial, assetRegister?.modern ? "overview" : "active");
  });

  const activity = getLastActivityForAsset(a.serial_number);

  let activityHtml = `
    <span class="activity muted">
      🕒 No activity
    </span>
  `;

  if (activity) {
    activityHtml = activity.is_breakdown
      ? `<span class="activity danger activity-badge"><span><span class="asset-register-icon" aria-hidden="true">⚠</span> Last breakdown</span><strong>${assetCardText(activity.when)}</strong></span>`
      : `<span class="activity ok activity-badge"><span><span class="asset-register-icon" aria-hidden="true">🕒</span> Last maintenance</span><strong>${assetCardText(activity.when)}</strong></span>`;
  }

  const stats = getAssetTaskStats(a.id);
  const hasOverdue = stats.overdue > 0;
  card.classList.toggle("is-idle", isIdle);
  card.classList.toggle("is-overdue", hasOverdue);

  card.innerHTML = `
    <div class="asset-register-top">
      <span class="asset-register-line">LINE <strong>${assetCardText(a.line)}</strong></span>
      <span class="asset-register-state ${isIdle ? "idle" : "active"}">${isIdle ? "IDLE" : "ACTIVE"}</span>
    </div>
    <div class="asset-card-header">
      <div class="asset-card-title">${assetCardText(a.model)}</div>
      <div class="asset-card-sn">SN: ${assetCardText(a.serial_number)}</div>
    </div>
    <div class="asset-card-stats">
      <span class="stat"><span class="asset-register-icon" aria-hidden="true">🛠</span> Active <strong>${stats.active}</strong></span>
      <span class="stat asset-register-overdue"><span class="asset-register-icon" aria-hidden="true">⏰</span> Overdue <strong>${stats.overdue}</strong></span>
    </div>
    <div class="asset-card-preventive">
      <span><span class="asset-register-icon" aria-hidden="true">⏱</span> Next 30 days</span>
      <strong>~${stats.workloadHours30d} h</strong>
    </div>
    <div class="asset-card-activity">${activityHtml}</div>
    <div class="asset-card-actions">
      <button class="asset-card-more" type="button" title="More actions">⋯ Actions</button>
      <div class="asset-card-menu" style="display:none;">
        <button class="asset-card-menu-item add-task">➕ Add Task</button>
        <button class="asset-card-menu-item edit">✏️ Edit</button>
        <button type="button" class="asset-card-menu-item archive">🚫 Archive</button>
        <button type="button" class="asset-card-menu-item idle">⏸ Set Idle</button>
        <button type="button" class="asset-card-menu-item resume">▶ Resume</button>
      </div>
    </div>
  `;
  // Breakdown activity opens Breakdowns; other activity retains History.
  const activityEl = card.querySelector(".activity-badge");
  if (activityEl) {
    activityEl.addEventListener("click", async e => {
      e.stopPropagation();
      await openAssetViewBySerial(a.serial_number);
      activateAssetTab(activity.is_breakdown ? "breakdowns" : "history");
    });
  }

  // ---- Assets Index Menu & actions ----
  const moreBtn = card.querySelector(".asset-card-more");
  const menu = card.querySelector(".asset-card-menu");
  const addTaskItem = card.querySelector(".asset-card-menu-item.add-task");
  const editItem = card.querySelector(".asset-card-menu-item.edit");
  const archiveItem = card.querySelector(".asset-card-menu-item.archive");
  const idleItem = card.querySelector(".asset-card-menu-item.idle");
  const resumeItem = card.querySelector(".asset-card-menu-item.resume");

  moreBtn?.addEventListener("click", e => {
    e.stopPropagation();
    menu.style.display = menu.style.display === "block" ? "none" : "block";
  });

  // Add Task
  addTaskItem?.addEventListener("click", e => {
    e.stopPropagation();
    menu.style.display = "none";
    openAddTaskForAsset(a.model, a.serial_number, a.line);
  });

  // Edit
  editItem?.addEventListener("click", e => {
    e.stopPropagation();
    menu.style.display = "none";
    editAsset(a.id);
  });

  // Archive
  archiveItem?.addEventListener("click", e => {
    e.stopPropagation();
    console.warn("DEACTIVATE CALLED", a.id);
    menu.style.display = "none";

    const ok = confirm(
      "Archive this asset?\n\nThis will hide it from active views."
    );

    if (ok) {
      deactivateAsset(a.id);
    }
  });

  // 🟡 Set Idle
    idleItem?.addEventListener("click", async e => {
      e.stopPropagation();
      console.warn("IDLE CALLED", a.id);
      menu.style.display = "none";

      const currentLineFilter =
        document.getElementById("assetLineFilter")?.value || "all";

      const res = await fetch(`${API}/assets/${a.id}/idle`, {
        method: "POST"
      });

      if (!res.ok) {
        alert("Set Idle failed");
        return;
      }

      await loadAssets();
      await loadTasks();

      const lineFilter = document.getElementById("assetLineFilter");
      if (lineFilter) {
        lineFilter.value = currentLineFilter;
      }

      renderAssetsCards();
    });

  // 🟢 Resume
    resumeItem?.addEventListener("click", async e => {
      e.stopPropagation();
      menu.style.display = "none";

      const currentLineFilter =
        document.getElementById("assetLineFilter")?.value || "all";

      const res = await fetch(`${API}/assets/${a.id}/resume`, {
        method: "POST"
      });

      if (!res.ok) {
        alert("Resume failed");
        return;
      }

      await loadAssets();
      await loadTasks();

      const lineFilter = document.getElementById("assetLineFilter");
      if (lineFilter) {
        lineFilter.value = currentLineFilter;
      }

      renderAssetsCards();

      if (state.currentAssetSerial && typeof refreshAssetView === "function") {
        await refreshAssetView();
      }
    });
      assetRegister?.add(card, a, stats, activity);
      wrap.appendChild(card);
    });

  // Apply role visibility on newly rendered action areas
  if (typeof applyRoleVisibility === "function") {
    applyRoleVisibility();
  }
  // 🔒 Apply admin restrictions (hide Edit / Archive for non-admin)
  if (typeof applyRolePermissions === "function") {
    applyRolePermissions();
  }
  assetRegister?.update();
}

/* =====================
   GET LAST ACTIVITY FOR ASSET
===================== */

function getLastActivityForAsset(serial) {
  if (!Array.isArray(state.executionsData) || !serial) return null;

  const list = state.executionsData
    .filter(e => String(e.serial_number || "").trim() === String(serial).trim())
    .sort((a, b) => new Date(b.executed_at || 0) - new Date(a.executed_at || 0));

  if (!list.length) return null;

  const last = list[0];

  const when = typeof formatRelativeDate === "function"
    ? formatRelativeDate(last.executed_at)
    : new Date(last.executed_at).toLocaleDateString("el-GR");

  const execType = getExecutionType(last);

  return {
    kind: execType,
    is_breakdown:
      execType === "restoration" ||
      execType === "unplanned",
    when
  };
}

/*============================
    POPULATE ASSET LINE FILTER
 ============================*/

function populateAssetLineFilter() {
  const sel = document.getElementById("assetLineFilter");
  if (!sel) return;

  sel.innerHTML = `<option value="all">All</option>`;

  const lines = [...new Set(
    state.assetsData.map(a => a.line).filter(Boolean)
  )];

  lines.sort().forEach(line => {
    const opt = document.createElement("option");
    opt.value = line;
    opt.textContent = line;
    sel.appendChild(opt);
  });
}

// =====================
// EDIT ASSET MODAL
// =====================

let editingAssetId = null;

// ============================================================
// EDIT ASSET — PHOTO SELECTION STATE
//
// Phase 1:
// Holds only the photo selected in the browser.
//
// No upload is performed yet.
// ============================================================

let editAssetPhotoFile = null;

let editAssetPhotoPreviewUrl = null;

// ============================================================
// EDIT ASSET PHOTO — SCOPE STATE
//
// MODEL:
// Photo shared by all Assets with the same Model.
//
// ASSET:
// Photo only for the currently edited Asset.
// ============================================================

let editAssetPhotoScope = "MODEL";

async function editAsset(assetId) {
  try {
    const asset = state.assetsData.find(a => a.id === assetId);
    if (!asset) return alert("Asset not found");

    editingAssetId = assetId;

    // ⬇️ LOAD LINES SAFELY
    const lines = await loadLinesOnce();

    // Populate fields
    getEl("edit-asset-model").value = asset.model || "";
    getEl("edit-asset-serial").value = asset.serial_number || "";
    getEl("edit-asset-description").value = asset.description || "";

    // Populate line dropdown
    const lineSel = getEl("edit-asset-line");
    lineSel.innerHTML = "";

    lines.forEach(l => {
      const opt = document.createElement("option");
      opt.value = l.id;
      opt.textContent = l.code;
      if (l.id === asset.line_id) opt.selected = true;
      lineSel.appendChild(opt);
    });

    // EDIT ASSET — PHOTO INITIAL STATE
    //
    // Κάθε φορά που ανοίγει το Edit Asset:
    // - καθαρίζει pending photo
    // - default scope = MODEL
    // - εμφανίζει current photo
    // - ενημερώνει τα scope labels
    // ============================================================

    resetEditAssetPhotoSelection();


    editAssetPhotoScope =
      "MODEL";


    const modelScopeRadio =
      document.getElementById(
        "editAssetPhotoScopeModel"
      );


    const assetScopeRadio =
      document.getElementById(
        "editAssetPhotoScopeAsset"
      );


    if (modelScopeRadio) {
      modelScopeRadio.checked = true;
    }


    if (assetScopeRadio) {
      assetScopeRadio.checked = false;
    }


    renderEditAssetCurrentPhoto(
      asset
    );


    updateEditAssetPhotoScopeUi(
      asset
    );

    getEl("editAssetOverlay").style.display = "flex";
  } catch (err) {
    console.error("editAsset ERROR:", err);
    alert("Failed to open edit asset");
  }
}

// ============================================================
// RESET EDIT ASSET PHOTO SELECTION
//
// Clears only the pending browser selection.
// Does NOT remove the saved Asset photo.
// ============================================================

function resetEditAssetPhotoSelection() {

  editAssetPhotoFile =
    null;


  // Revoke previous temporary object URL
  // to avoid keeping browser memory allocated.
  if (editAssetPhotoPreviewUrl) {

    URL.revokeObjectURL(
      editAssetPhotoPreviewUrl
    );

    editAssetPhotoPreviewUrl =
      null;

  }


  const input =
    document.getElementById(
      "editAssetPhotoInput"
    );


  const clearBtn =
    document.getElementById(
      "editAssetClearPhotoBtn"
    );


  const fileName =
    document.getElementById(
      "editAssetPhotoFileName"
    );


  if (input) {
    input.value = "";
  }


  if (clearBtn) {
    clearBtn.style.display = "none";
  }


  if (fileName) {
    fileName.textContent =
      "No new photo selected";
  }

}

/* ============================================================
   EDIT ASSET — RENDER CURRENT EFFECTIVE PHOTO

   Uses the same backend resolver as Asset View:

   ASSET photo
   ↓
   MODEL photo
   ↓
   no photo

   DOM:
   - #editAssetPhotoPreview
   - #editAssetPhotoFallback
   - #editAssetPhotoFileName
   - #editAssetPhotoScopeInfo
============================================================ */

async function renderEditAssetCurrentPhoto(
  asset
) {

  /* =====================
     GET DOM ELEMENTS
  ===================== */

  const previewEl =
    document.getElementById(
      "editAssetPhotoPreview"
    );


  const fallbackEl =
    document.getElementById(
      "editAssetPhotoFallback"
    );


  const fileNameEl =
    document.getElementById(
      "editAssetPhotoFileName"
    );


  const scopeInfoEl =
    document.getElementById(
      "editAssetPhotoScopeInfo"
    );


  /* =====================
     SAFE EXIT
  ===================== */

  if (
    !previewEl ||
    !fallbackEl
  ) {

    return;

  }


  /* =====================
     RESET DISPLAY
  ===================== */

  previewEl.removeAttribute(
    "src"
  );


  previewEl.style.display =
    "none";


  fallbackEl.style.display =
    "";


  if (
    fileNameEl
  ) {

    fileNameEl.textContent =
      "No photo selected";

  }


  /* =====================
     VALIDATE ASSET
  ===================== */

  const assetId =
    Number(
      asset?.id
    );


  if (
    !Number.isInteger(assetId) ||
    assetId <= 0
  ) {

    return;

  }


  try {

    /* ========================================================
       LOAD EFFECTIVE PHOTO

       Backend resolves:
       ASSET > MODEL > none
    ======================================================== */

    const photo =
      await loadEffectiveAssetPhoto(
        assetId
      );


    /* =====================
       NO CURRENT PHOTO
    ===================== */

    if (
      !photo?.hasPhoto ||
      !photo?.url
    ) {

      if (
        scopeInfoEl
      ) {

        scopeInfoEl.textContent =
          "No current Asset / Model photo.";

      }

      return;

    }


    /* ========================================================
       SAFETY CHECK

       User may have opened another Asset while
       the request was still running.
    ======================================================== */

    if (
      Number(
        editingAssetId
      ) !== assetId
    ) {

      return;

    }


    /* =====================
       PHOTO METADATA
    ===================== */

    if (
      fileNameEl
    ) {

      fileNameEl.textContent =
        photo.fileName ||
        "Current photo";

    }


    if (
      scopeInfoEl
    ) {

      if (
        photo.source === "ASSET"
      ) {

        scopeInfoEl.textContent =
          "Current photo: Asset-specific";

      }

      else if (
        photo.source === "MODEL"
      ) {

        scopeInfoEl.textContent =
          `Current photo: shared MODEL photo (${asset?.model || ""})`;

      }

      else {

        scopeInfoEl.textContent =
          "Current photo";

      }

    }


    /* =====================
       LOAD IMAGE
    ===================== */

    previewEl.src =
      photo.url;


    previewEl.alt =
      `${asset?.model || "Asset"} ${
        asset?.serial_number || ""
      }`.trim();


    previewEl.dataset.photoSource =
      photo.source || "";


    previewEl.dataset.attachmentId =
      String(
        photo.attachmentId || ""
      );


    /* =====================
       IMAGE LOAD SUCCESS
    ===================== */

    previewEl.onload =
      () => {

        previewEl.style.display =
          "";


        fallbackEl.style.display =
          "none";

      };


    /* =====================
       IMAGE LOAD FAILURE
    ===================== */

    previewEl.onerror =
      () => {

        previewEl.style.display =
          "none";


        fallbackEl.style.display =
          "";

      };


  } catch (err) {

    console.error(
      "EDIT ASSET PHOTO ERROR:",
      err
    );


    previewEl.style.display =
      "none";


    fallbackEl.style.display =
      "";


    if (
      scopeInfoEl
    ) {

      scopeInfoEl.textContent =
        "Unable to load current photo.";

    }

  }

}

// ============================================================
// UPDATE EDIT ASSET PHOTO SCOPE UI
//
// Updates the explanatory text using the Asset currently
// being edited.
//
// Example:
//
// MODEL:
// "Applies to all PMC500 Assets"
//
// ASSET:
// "Applies only to SN 10152050"
// ============================================================

function updateEditAssetPhotoScopeUi(asset) {

  if (!asset) {
    return;
  }


  const model =
    String(
      asset.model || "this model"
    ).trim();


  const serial =
    String(
      asset.serial_number || "-"
    ).trim();


  const modelText =
    document.getElementById(
      "editAssetPhotoModelScopeText"
    );


  const assetText =
    document.getElementById(
      "editAssetPhotoAssetScopeText"
    );


  const info =
    document.getElementById(
      "editAssetPhotoScopeInfo"
    );


  // ==========================================================
  // OPTION DESCRIPTIONS
  // ==========================================================

  if (modelText) {

    modelText.textContent =
      `Applies to all ${model} Assets`;

  }


  if (assetText) {

    assetText.textContent =
      `Applies only to SN ${serial}`;

  }


  // ==========================================================
  // CURRENT SELECTION MESSAGE
  // ==========================================================

  if (info) {

    if (
      editAssetPhotoScope === "MODEL"
    ) {

      info.textContent =
        `Model photo · all ${model} Assets will use this photo unless an Asset-specific photo exists.`;

    }
    else {

      info.textContent =
        `Asset-specific photo · only SN ${serial} will use this photo.`;

    }

  }

}

/* ============================================================
   ASSET PHOTO — LOAD EFFECTIVE PHOTO

   Flow:

   1. Ask backend which photo applies to this Asset:
      GET /assets/:id/photo

   Backend priority:
      ASSET-specific photo
      ↓
      MODEL photo
      ↓
      no photo

   2. If a photo exists, use the existing secure attachment
      endpoint to obtain a temporary signed R2 URL:

      GET /attachments/:attachmentId/open

   RETURNS:

   {
     hasPhoto: true,
     source: "ASSET" | "MODEL",
     attachmentId: 25,
     fileName: "...",
     url: "https://temporary-r2-url..."
   }

   OR:

   {
     hasPhoto: false,
     source: null,
     url: null
   }
============================================================ */

async function loadEffectiveAssetPhoto(assetId) {

  /* =====================
     VALIDATE ASSET ID
  ===================== */

  const normalizedAssetId =
    Number(
      assetId
    );


  if (
    !Number.isInteger(
      normalizedAssetId
    ) ||
    normalizedAssetId <= 0
  ) {

    return {
      hasPhoto:
        false,

      source:
        null,

      attachmentId:
        null,

      fileName:
        null,

      url:
        null
    };

  }


  /* ==========================================================
     STEP 1
     LOAD EFFECTIVE PHOTO METADATA
  ========================================================== */

  const photoResponse =
    await fetch(
      `${API}/assets/${normalizedAssetId}/photo`
    );


  const photoResult =
    await photoResponse
      .json()
      .catch(
        () => ({})
      );


  if (
    !photoResponse.ok
  ) {

    throw new Error(
      photoResult?.error ||
      "Failed to load Asset photo"
    );

  }


  /* ==========================================================
     NO PHOTO

     Backend returned:
     photo: null
  ========================================================== */

  if (
    !photoResult?.photo?.id
  ) {

    return {
      hasPhoto:
        false,

      source:
        photoResult?.source || null,

      attachmentId:
        null,

      fileName:
        null,

      url:
        null
    };

  }


  const attachmentId =
    Number(
      photoResult.photo.id
    );


  if (
    !Number.isInteger(
      attachmentId
    ) ||
    attachmentId <= 0
  ) {

    throw new Error(
      "Invalid Asset photo attachment ID"
    );

  }


  /* ==========================================================
     STEP 2
     GET TEMPORARY SIGNED R2 URL

     Reuses existing secure attachment endpoint.
  ========================================================== */

  const openResponse =
    await fetch(
      `${API}/attachments/${attachmentId}/open`
    );


  const openResult =
    await openResponse
      .json()
      .catch(
        () => ({})
      );


  if (
    !openResponse.ok
  ) {

    throw new Error(
      openResult?.error ||
      "Failed to open Asset photo"
    );

  }


  /* ==========================================================
     SUCCESS
  ========================================================== */

  return {

    hasPhoto:
      true,

    source:
      photoResult?.source || null,

    attachmentId,

    fileName:
      photoResult.photo.file_name || null,

    mimeType:
      photoResult.photo.mime_type || null,

    scope:
      photoResult.photo.scope || null,

    model:
      photoResult.photo.model || null,

    url:
      openResult?.url || null

  };

}

/* ============================================================
   EDIT ASSET — UPLOAD PENDING PRIMARY PHOTO

   Runs ONLY when the user has selected a new photo.

   Uses existing backend endpoint:

   POST /attachments/ASSET/:assetId

   Multipart fields:
   - files
   - purpose = PRIMARY_PHOTO
   - scope   = MODEL | ASSET
   - uploaded_by_id (optional)

   Backend already handles:
   - MODEL resolution from assets table
   - replacement of previous MODEL photo
   - replacement of previous ASSET photo
   - R2 cleanup
============================================================ */

async function uploadPendingEditAssetPhoto(
  assetId
) {

  /* =====================
     NO NEW PHOTO
     
     Normal Edit Asset Save continues
     without doing anything here.
  ===================== */

  if (
    !editAssetPhotoFile
  ) {

    return null;

  }


  /* =====================
     VALIDATE ASSET ID
  ===================== */

  const normalizedAssetId =
    Number(
      assetId
    );


  if (
    !Number.isInteger(
      normalizedAssetId
    ) ||
    normalizedAssetId <= 0
  ) {

    throw new Error(
      "Invalid Asset ID for photo upload"
    );

  }


  /* =====================
     VALIDATE PHOTO SCOPE
  ===================== */

  const normalizedScope =
    String(
      editAssetPhotoScope || ""
    )
      .trim()
      .toUpperCase();


  if (
    normalizedScope !== "MODEL" &&
    normalizedScope !== "ASSET"
  ) {

    throw new Error(
      "Asset photo scope must be MODEL or ASSET"
    );

  }


  /* =====================
     BUILD MULTIPART DATA
  ===================== */

  const formData =
    new FormData();


  formData.append(
    "files",
    editAssetPhotoFile
  );


  formData.append(
    "purpose",
    "PRIMARY_PHOTO"
  );


  formData.append(
    "scope",
    normalizedScope
  );


  /* ==========================================================
     OPTIONAL UPLOADER

     Reuses the technician ID already stored by the CMMS.

     If no technician is stored, the backend accepts NULL.
  ========================================================== */

  const uploadedById =
    localStorage.getItem(
      TECHNICIAN_ID_STORAGE_KEY
    );


  if (
    uploadedById
  ) {

    formData.append(
      "uploaded_by_id",
      uploadedById
    );

  }


  /* =====================
     UPLOAD PHOTO
  ===================== */

  const response =
    await fetch(
      `${API}/attachments/ASSET/${normalizedAssetId}`,
      {
        method:
          "POST",

        body:
          formData
      }
    );


  const result =
    await response
      .json()
      .catch(
        () => ({})
      );


  if (
    !response.ok
  ) {

    throw new Error(
      result?.error ||
      "Asset photo upload failed"
    );

  }


  /* =====================
     SUCCESS
  ===================== */

  return result;

}

// ============================================================
// EDIT ASSET — PHOTO PICKER
// ============================================================

document
  .getElementById(
    "editAssetChoosePhotoBtn"
  )
  ?.addEventListener(
    "click",
    () => {

      document
        .getElementById(
          "editAssetPhotoInput"
        )
        ?.click();

    }
  );


// ============================================================
// EDIT ASSET — PHOTO FILE SELECTED
// ============================================================

document
  .getElementById(
    "editAssetPhotoInput"
  )
  ?.addEventListener(
    "change",
    event => {

      const file =
        event.target.files?.[0];


      if (!file) {
        return;
      }


      // ======================================================
      // VALIDATE FILE TYPE
      // ======================================================

      const allowedTypes =
        [
          "image/jpeg",
          "image/png",
          "image/webp"
        ];


      if (
        !allowedTypes.includes(
          file.type
        )
      ) {

        alert(
          "Please select a JPG, PNG or WEBP image."
        );

        event.target.value =
          "";

        return;

      }


      // ======================================================
      // VALIDATE FILE SIZE
      // Max 5 MB
      // ======================================================

      const maxBytes =
        5 *
        1024 *
        1024;


      if (
        file.size >
        maxBytes
      ) {

        alert(
          "Asset photo must be smaller than 5 MB."
        );

        event.target.value =
          "";

        return;

      }


      // ======================================================
      // CLEAR PREVIOUS TEMPORARY PREVIEW
      // ======================================================

      if (
        editAssetPhotoPreviewUrl
      ) {

        URL.revokeObjectURL(
          editAssetPhotoPreviewUrl
        );

      }


      // ======================================================
      // STORE NEW SELECTION
      // ======================================================

      editAssetPhotoFile =
        file;


      editAssetPhotoPreviewUrl =
        URL.createObjectURL(
          file
        );


      // ======================================================
      // UPDATE PREVIEW
      // ======================================================

      const preview =
        document.getElementById(
          "editAssetPhotoPreview"
        );


      const fallback =
        document.getElementById(
          "editAssetPhotoFallback"
        );


      const clearBtn =
        document.getElementById(
          "editAssetClearPhotoBtn"
        );


      const fileName =
        document.getElementById(
          "editAssetPhotoFileName"
        );


      if (preview) {

        preview.src =
          editAssetPhotoPreviewUrl;

        preview.style.display =
          "block";

      }


      if (fallback) {

        fallback.style.display =
          "none";

      }


      if (clearBtn) {

        clearBtn.style.display =
          "inline-flex";

      }


      if (fileName) {

        fileName.textContent =
          file.name;

      }

    }
  );


// ============================================================
// EDIT ASSET — CLEAR PENDING PHOTO
//
// Cancels only the newly selected photo.
// It does NOT delete the existing saved photo.
// ============================================================

document
  .getElementById(
    "editAssetClearPhotoBtn"
  )
  ?.addEventListener(
    "click",
    () => {

      const asset =
        Array.isArray(
          state.assetsData
        )
          ? state.assetsData.find(
              a =>
                Number(a.id) ===
                Number(editingAssetId)
            )
          : null;


      resetEditAssetPhotoSelection();


      // Restore currently saved Asset photo.
      if (asset) {

        renderEditAssetCurrentPhoto(
          asset
        );

      }

    }
  );

  // ============================================================
  // EDIT ASSET PHOTO — SCOPE CHANGE
  //
  // Updates only frontend state at this stage.
  // No DB or upload changes yet.
  // ============================================================

  document
    .querySelectorAll(
      'input[name="editAssetPhotoScope"]'
    )
    .forEach(radio => {

      radio.addEventListener(
        "change",
        event => {

          if (!event.target.checked) {
            return;
          }


          // ====================================================
          // SAVE CURRENT SCOPE
          // ====================================================

          editAssetPhotoScope =
            event.target.value === "ASSET"
              ? "ASSET"
              : "MODEL";


          // ====================================================
          // GET CURRENT ASSET
          // ====================================================

          const asset =
            Array.isArray(state.assetsData)
              ? state.assetsData.find(
                  item =>
                    Number(item.id) ===
                    Number(editingAssetId)
                )
              : null;


          // ====================================================
          // REFRESH DESCRIPTION
          // ====================================================

          if (asset) {

            updateEditAssetPhotoScopeUi(
              asset
            );

          }

        }
      );

    });

/* =====================
   SAVE EDIT ASSET (PATCH)

   Flow:
   1. Save Asset metadata
   2. If a new photo was selected, upload it
   3. Close modal
   4. Refresh Asset data

   IMPORTANT:
   Photo upload happens AFTER the Asset PATCH.

   This ensures MODEL scope uses the latest
   model value already stored in the database.
===================== */

getEl("saveEditAssetBtn")?.addEventListener(
  "click",

  async () => {

    /* =====================
       VALIDATE EDIT STATE
    ===================== */

    if (
      !editingAssetId
    ) {

      return;

    }


    /* =====================
       BUILD ASSET PAYLOAD
    ===================== */

    const payload = {

      model:
        getEl(
          "edit-asset-model"
        ).value.trim(),

      serial_number:
        getEl(
          "edit-asset-serial"
        ).value.trim(),

      description:
        getEl(
          "edit-asset-description"
        ).value.trim(),

      line_id:
        Number(
          getEl(
            "edit-asset-line"
          ).value
        )

    };


    /* =====================
       REQUIRED FIELDS
    ===================== */

    if (
      !payload.model ||
      !payload.serial_number ||
      !payload.line_id
    ) {

      return alert(
        "Line, Machine and Serial are required"
      );

    }


    try {

      /* =====================================================
         STEP 1
         SAVE ASSET METADATA
      ===================================================== */

      const res =
        await fetch(
          `${API}/assets/${editingAssetId}`,
          {
            method:
              "PATCH",

            headers: {
              "Content-Type":
                "application/json",

              "x-cmms-role":
                window.currentUserRole
            },

            body:
              JSON.stringify(
                payload
              )
          }
        );


      /* =====================
         PATCH ERROR
      ===================== */

      if (
        !res.ok
      ) {

        const err =
          await res
            .json()
            .catch(
              () => ({})
            );


        throw new Error(
          err?.error ||
          "Update failed"
        );

      }


      /* =====================================================
         STEP 2
         UPLOAD NEW PRIMARY PHOTO

         Runs ONLY if the user selected a new photo.

         Scope comes from:
         editAssetPhotoScope

         Allowed:
         - MODEL
         - ASSET

         Backend handles replacement of the previous
         primary photo automatically.
      ===================================================== */

      if (
        editAssetPhotoFile
      ) {

        await uploadPendingEditAssetPhoto(
          editingAssetId
        );

      }


      /* =====================================================
         STEP 3
         CLOSE EDIT MODAL

         IMPORTANT:
         This happens AFTER photo upload because closing
         the modal resets the pending photo state.
      ===================================================== */

      closeEditAsset();


      /* =====================================================
         STEP 4
         REFRESH ASSET DATA
      ===================================================== */

      await loadAssets();

      await loadTasks();

      await loadHistory();


      /* =====================================================
         OPTIONAL:
         If Asset View is currently open, refresh it as well.

         This makes the new photo appear immediately
         without reopening the Asset View.
      ===================================================== */

      if (
        state.currentAssetSerial
      ) {

        await refreshAssetView();

      }

    } catch (err) {

      console.error(
        "SAVE EDIT ASSET ERROR:",
        err
      );


      alert(
        err.message ||
        "Failed to update Asset"
      );

    }

  }
);

  function closeEditAsset() {
    editingAssetId = null;
    document.getElementById("editAssetOverlay").style.display = "none";
  }

/* =====================
   DEACTIVATE ASSET
===================== */
async function deactivateAsset(id) {
  const res = await fetch(`${API}/assets/${id}/deactivate`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "x-cmms-role": window.currentUserRole  // 👈 ΚΡΙΣΙΜΟ
    }
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || "Deactivate failed");
  }

  await loadAssets();
}

// =====================
// SET VISIBLE ASSETS IDLE
// =====================
async function setAllAssetsIdle() {

  const assets = Array.isArray(state.assetsData)
    ? state.assetsData
    : [];

  const selectedLine =
    document.getElementById("assetLineFilter")?.value || "all";

  // Assets που βλέπει αυτή τη στιγμή ο χρήστης
  const visibleAssets = assets.filter(asset =>
    selectedLine === "all" ||
    String(asset.line || "") === String(selectedLine)
  );

  // Από αυτά, μόνο όσα δεν είναι ήδη idle
  const idleScope = assetRegister?.visibleIds();
  const assetsToIdle = visibleAssets.filter(
    asset => !asset.idle_since && (!idleScope || idleScope.has(String(asset.id)))
  );

  if (assetsToIdle.length === 0) {
    if (idleScope) return alert("No visible active assets to set idle.");
    alert(
      selectedLine === "all"
        ? "All assets are already idle."
        : `All visible assets in Line ${selectedLine} are already idle.`
    );
    return;
  }

  const scopeLabel =
    selectedLine === "all"
      ? "ALL visible assets"
      : `${idleScope ? "visible " : ""}assets in Line ${selectedLine}`;

  const ok = confirm(
    `Set ${scopeLabel} to IDLE?\n\n` +
    `${assetsToIdle.length} asset(s) will be set to idle.\n\n` +
    `Assets already idle will not be changed.`
  );

  if (!ok) return;

  const button =
    document.getElementById("setAllAssetsIdleBtn");

  try {

    if (button) {
      button.disabled = true;
      button.textContent = "⏳ Setting Idle...";
    }

    const res = await fetch(
      `${API}/assets/idle-all`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          asset_ids: assetsToIdle.map(asset => asset.id)
        })
      }
    );

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));

      throw new Error(
        err.error || "Set assets idle failed"
      );
    }

    const result = await res.json();

    await loadAssets();
    await loadTasks();

    // Κρατάμε το υπάρχον Line filter
    const lineFilter =
      document.getElementById("assetLineFilter");

    if (lineFilter) {
      lineFilter.value = selectedLine;
    }

    renderAssetsCards();

    alert(
      `${result.updated || 0} asset(s) set to idle successfully.`
    );

  } catch (err) {

    console.error(
      "SET FILTERED ASSETS IDLE ERROR:",
      err
    );

    alert(err.message);

  } finally {

    if (button) {
      button.disabled = false;
      button.textContent = "⏸ Set All Idle";
    }

  }
}

document.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("setAllAssetsIdleBtn");

  if (btn) {
    btn.onclick = setAllAssetsIdle;
  }
});

const resumeAllBtn =
  document.getElementById("resumeAllAssetsBtn");

if (resumeAllBtn) {
  resumeAllBtn.onclick = resumeAllAssets;
}

// =====================
// RESUME VISIBLE ASSETS
// =====================
async function resumeAllAssets() {

  const assets = Array.isArray(state.assetsData)
    ? state.assetsData
    : [];

  const selectedLine =
    document.getElementById("assetLineFilter")?.value || "all";

  // Assets που βλέπει ο χρήστης
  const visibleAssets = assets.filter(asset =>
    selectedLine === "all" ||
    String(asset.line || "") === String(selectedLine)
  );

  // Μόνο όσα είναι πραγματικά IDLE
  const resumeScope = assetRegister?.visibleIds();
  const assetsToResume = visibleAssets.filter(
    asset => !!asset.idle_since && (!resumeScope || resumeScope.has(String(asset.id)))
  );

  if (assetsToResume.length === 0) {
    if (resumeScope) return alert("No visible idle assets to resume.");
    alert(
      selectedLine === "all"
        ? "No idle assets to resume."
        : `No idle assets in Line ${selectedLine}.`
    );

    return;
  }

  const scopeLabel =
    selectedLine === "all"
      ? "ALL visible idle assets"
      : `${resumeScope ? "visible " : ""}idle assets in Line ${selectedLine}`;

  /* =====================
    CONFIRM RESUME

    Only current/future Preventive Tasks
    will have their due dates shifted.
  ===================== */

  const ok = confirm(
    `Resume ${scopeLabel}?\n\n` +
    `${assetsToResume.length} asset(s) will be resumed.\n\n` +
    `Current and future Preventive task due dates will be shifted by each asset's idle time.`
  );

  if (!ok) return;

  const button =
    document.getElementById("resumeAllAssetsBtn");

  try {

    if (button) {
      button.disabled = true;
      button.textContent = "⏳ Resuming...";
    }

    const res = await fetch(
      `${API}/assets/resume-all`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          asset_ids: assetsToResume.map(asset => asset.id)
        })
      }
    );

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));

      throw new Error(
        err.error || "Resume assets failed"
      );
    }

    const result = await res.json();

    await loadAssets();
    await loadTasks();

    // Κρατάμε το υπάρχον line filter
    const lineFilter =
      document.getElementById("assetLineFilter");

    if (lineFilter) {
      lineFilter.value = selectedLine;
    }

    renderAssetsCards();

    if (
      state.currentAssetSerial &&
      typeof refreshAssetView === "function"
    ) {
      await refreshAssetView();
    }

    alert(
      `${result.updated || 0} asset(s) resumed successfully.`
    );

  } catch (err) {

    console.error(
      "RESUME FILTERED ASSETS ERROR:",
      err
    );

    alert(err.message);

  } finally {

    if (button) {
      button.disabled = false;
      button.textContent = "▶ Resume All";
    }

  }
}

/* =====================
   ADD ASSET MODAL – SAFE OPEN
===================== */

document.addEventListener("DOMContentLoaded", () => {
  const addBtn = document.getElementById("addAssetBtn");
  const overlay = document.getElementById("addAssetOverlay");
  const cancelBtn = document.getElementById("cancelAssetBtn");

  if (!addBtn || !overlay) {
    console.warn("Add Asset elements not found");
    return;
  }

  // OPEN MODAL
  addBtn.addEventListener("click", e => {
    e.preventDefault();

    if (window.currentUserRole !== "admin") {
      alert("Admin only action");
      return;
    }
    loadLinesForAsset(); // 👈 ΕΔΩ
    loadMachineModelsForAsset();

    overlay.style.display = "flex";
  });

  // CLOSE MODAL
  cancelBtn?.addEventListener("click", () => {
    overlay.style.display = "none";
  });
});

/* =====================
   ADD ASSET – OTHER TOGGLE (FINAL, SAFE)
   Works with value="__other__"
===================== */

document.addEventListener("DOMContentLoaded", () => {
  const lineSelect = document.getElementById("assetLine");
  const machineSelect = document.getElementById("assetMachine");

  const newLineField = document.getElementById("newLineField");
  const newMachineField = document.getElementById("newMachineField");

  // LINE → Other
  lineSelect?.addEventListener("change", () => {
    const isOther = lineSelect.value === "__other__";

    if (newLineField) {
      newLineField.style.display = isOther ? "block" : "none";
    }

    if (!isOther) {
      const input = document.getElementById("assetNewLine");
      if (input) input.value = "";
    }
  });

  // MACHINE → Other
  machineSelect?.addEventListener("change", () => {
    const isOther = machineSelect.value === "__other__";

    if (newMachineField) {
      newMachineField.style.display = isOther ? "block" : "none";
    }

    if (!isOther) {
      const input = document.getElementById("assetNewMachine");
      if (input) input.value = "";
    }
  });
});

/* =====================
   DELETE ASSET
===================== */

async function deleteAsset(id) {
  // ROLE GUARD — only planner / admin
  if (!hasRole("planner", "admin")) {
    alert("You are not allowed to delete assets");
    return;
  }

  if (!confirm("Διαγραφή asset;")) return;

  try {
    await fetch(`${API}/assets/${id}`, { method: "DELETE" });
    loadAssets();
  } catch (err) {
    alert("Failed to delete asset");
    console.error(err);
  }
}

/* =====================
   LOAD LINES (FOR ADD ASSET)
===================== */
async function loadLinesForAsset() {
  const select = document.getElementById("assetLine");
  if (!select) return;

  try {
    const res = await fetch(`${API}/lines`);
    const lines = await res.json();

    select.innerHTML = `<option value="">Select Line</option>`;

    lines.forEach(l => {
      const opt = document.createElement("option");
      opt.value = l.code;
      opt.textContent = l.code;
      select.appendChild(opt);
    });

    // ➕ OTHER
    const other = document.createElement("option");
    other.value = "__other__";
    other.textContent = "➕ Other (new line)";
    select.appendChild(other);

  } catch (err) {
    console.error("LOAD LINES ERROR:", err);
  }
}

/* =====================
   LOAD MACHINE MODELS (FOR ADD ASSET)
   Backend returns: ["PMC250","PMC300",...]
===================== */

async function loadMachineModelsForAsset() {
  const select = document.getElementById("assetMachine");
  if (!select) return;

  try {
    const res = await fetch(`${API}/asset-models`);
    const models = await res.json();

    select.innerHTML = `<option value="">Select Machine</option>`;

    models.forEach(model => {
      if (!model) return;

      const opt = document.createElement("option");
      opt.value = model;
      opt.textContent = model;
      select.appendChild(opt);
    });

    // ➕ OTHER OPTION
    const other = document.createElement("option");
    other.value = "__other__";
    other.textContent = "➕ Other (new machine)";
    select.appendChild(other);

  } catch (err) {
    console.error("LOAD MACHINE MODELS ERROR:", err);
  }
}

/* =====================
   CLOSE ASSET MENUS
   ON OUTSIDE CLICK
===================== */
document.addEventListener("click", e => {

  document
    .querySelectorAll(".asset-card-menu")
    .forEach(menu => {

      const card = menu.closest(".asset-card");

      if (
        card &&
        !card.contains(e.target)
      ) {
        menu.style.display = "none";
      }

    });
});

/* =====================
   APPLY ROLE PERMISSIONS
   Hide Edit / Archive for non-admins
===================== */

function applyRolePermissions() {

  const isAdmin =
    window.currentUserRole === "admin";

  console.log("APPLY ROLE PERMISSIONS:", {
    role: window.currentUserRole,
    isAdmin
  });

  document
    .querySelectorAll(".asset-card-menu .edit")
    .forEach(btn => {
      btn.style.display = isAdmin ? "" : "none";
    });

  document
    .querySelectorAll(".asset-card-menu .archive")
    .forEach(btn => {
      btn.style.display = isAdmin ? "" : "none";
    });
}
