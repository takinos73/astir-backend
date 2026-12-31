// =====================
// TASKS FEATURE
// =====================

console.log("TASKS.JS LOADED");

// =====================
// TASKS PAGINATION
// =====================

const TASKS_DEFAULT_PAGE_SIZE = 20;
const TASKS_MIN_PAGE_SIZE = 10;
const TASKS_MAX_PAGE_SIZE = 25;

let tasksCurrentPage = 1;
let preventivePacksReadyToClose = [];

function getTasksPageSize() {
  const table = document.getElementById("tasksTable");
  const pagination = document.getElementById("tasksPagination");

  if (!table || table.offsetParent === null) {
    return TASKS_DEFAULT_PAGE_SIZE;
  }

  const tableTop = table.getBoundingClientRect().top;

  const paginationHeight =
    pagination?.getBoundingClientRect().height || 52;

  const tableHeadHeight =
    table.querySelector("thead")?.getBoundingClientRect().height || 40;

  const sampleRow =
    table.querySelector("tbody tr");

  const rowHeight =
    sampleRow?.getBoundingClientRect().height || 62;

  const bottomMargin = 48;

  const availableHeight =
    window.innerHeight
    - tableTop
    - tableHeadHeight
    - paginationHeight
    - bottomMargin;

  const calculated =
    Math.floor(availableHeight / rowHeight);

  return Math.min(
    TASKS_MAX_PAGE_SIZE,
    Math.max(TASKS_MIN_PAGE_SIZE, calculated)
  );
}

/* =====================
   LOAD TASKS
===================== */

async function loadTasks({signal, valid} = {}) {
  const previous = state.tasksData;
  // 🔒 force-close asset dropdown before rebuild
  const menu = document.getElementById("assetDropdownMenu");
  if (!valid && menu) menu.classList.remove("open");

  const readyVisitsRequest = fetch("/preventive-package-visits/ready-to-close", {
    signal, cache: "no-store"
  }).then(async response => {
    if (!response.ok) throw new Error("HTTP " + response.status);
    const { visits } = await response.json();
    if (!Array.isArray(visits)) throw new Error("Invalid ready visits response");
    return visits.map(visit => ({ ...visit, packReadyToClose: true, status: "Done" }));
  }).catch(error => {
    if (valid) return null;
    console.error("Could not refresh preventive packs ready to close:", error);
    return [];
  });

  const res = await fetch(`${API}/tasks`, {signal, cache: "no-store"});
  if (!res.ok) throw Error("HTTP " + res.status);
  const tasks = await res.json();
  const ready = await readyVisitsRequest;
  if (!Array.isArray(tasks) || (valid && (!valid() || previous !== state.tasksData))) return;
  state.tasksData = tasks;
  const openVisitIds = new Set(state.tasksData.map(task => task.preventive_package_visit_id));
  preventivePacksReadyToClose = (ready ?? preventivePacksReadyToClose)
    .filter(visit => !openVisitIds.has(visit.preventive_package_visit_id));

  updateKpis();
  if (!valid || !state.activeAssetFilter || state.activeAssetFilter === "all") buildAssetDropdown();
  if (!valid) initAssetDropdown();
  renderTable();
  if (valid) return loadCompletedKpi({signal, valid});
  loadCompletedKpi();

  if (typeof renderAssetDashboard === "function") {
    renderAssetDashboard();
  }

  const assetsTab = document.getElementById("tab-assets");
  if (assetsTab?.classList.contains("active")) {
    renderAssetsCards();
  }
}

//----------------------
// TASK TYPE HELPER
//----------------------

function getStatusFilterLabel() {
  if (state.activeTaskTypeFilter === "planned") return "Planned (Manual)";
  if (state.activeTaskTypeFilter === "preventive") return "Preventive";
  return "ALL";
}

function getAssetFilterLabel() {
  if (state.activeAssetFilter === "all" || !state.activeAssetFilter) {
    return "ALL MACHINES";
  }

  // expected format: "PMC250||437063"
  const [machine, serial] = state.activeAssetFilter.split("||");

  if (!machine) return "ALL MACHINES";

  return serial
    ? `${machine} (${serial})`
    : machine;
}

function getCurrentPeriodLabel() {
  // 🟢 αν υπάρχει custom date range
  if (state.taskDateFrom || state.taskDateTo) {
    const from = state.taskDateFrom ? formatDate(state.taskDateFrom) : "—";
    const to = state.taskDateTo ? formatDate(state.taskDateTo) : "—";
    return `${from} → ${to}`;
  }

  // 🟢 αλλιώς quick filter
  if (state.activeDateFilter && state.activeDateFilter !== "all") {
    return state.activeDateFilter.toUpperCase();
  }

  return "ALL";
}

// =====================
// TASK TYPE FILTER
// =====================
function filterByTaskType(tasks) {
  

  if (!Array.isArray(tasks)) return [];

  if (state.activeTaskTypeFilter === "planned") {
    return tasks.filter(t => !t.preventive_package_visit_id && isPlannedManual(t));
  }

  if (state.activeTaskTypeFilter === "preventive") {
    return tasks.filter(t => t.preventive_package_visit_id || isPreventive(t));
  }
console.log("filterByTaskType():", state.activeTaskTypeFilter, "sample:", tasks?.[0]);
  // implicit ALL
  return tasks;
}

// ======================
// FILTERED TASKS FOR PRINTING
// ======================

function getFilteredTasksForPrint() {

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const weekEnd = new Date(today);
  weekEnd.setDate(
    weekEnd.getDate() + 7
  );


  return filterByTaskType(
    state.tasksData
  )

    // ======================
    // ASSET FILTER
    // activeAssetFilter = asset_id
    // ======================

    .filter(t => {

      if (
        state.activeAssetFilter === "all" ||
        state.activeAssetFilter == null ||
        state.activeAssetFilter === ""
      ) {
        return true;
      }


      return (
        String(t.asset_id) ===
        String(state.activeAssetFilter)
      );

    })


    // ======================
    // QUICK DATE FILTER
    // Today / Week / Overdue
    // ======================

    .filter(t => {

      if (
        state.activeDateFilter === "all"
      ) {
        return true;
      }


      if (!t.due_date) {
        return false;
      }


      const due =
        new Date(
          t.due_date
        );

      due.setHours(
        0,
        0,
        0,
        0
      );


      if (
        state.activeDateFilter === "today"
      ) {

        return (
          due.getTime() ===
          today.getTime()
        );

      }


      if (
        state.activeDateFilter === "week"
      ) {

        return (
          due >= today &&
          due <= weekEnd
        );

      }


      if (
        state.activeDateFilter === "overdue"
      ) {

        return due < today;

      }


      return true;

    })


    // ======================
    // TASK DATE RANGE FILTER
    // ======================

    .filter(t => {

      if (
        !state.taskDateFrom &&
        !state.taskDateTo
      ) {
        return true;
      }


      if (!t.due_date) {
        return false;
      }


      const due =
        new Date(
          t.due_date
        );


      if (
        state.taskDateFrom &&
        due < state.taskDateFrom
      ) {
        return false;
      }


      if (
        state.taskDateTo &&
        due > state.taskDateTo
      ) {
        return false;
      }


      return true;

    });

}

function canEditTask(task) {
  return (
    task.status === "Planned" &&
    !isPreventive(task) &&     // excludes package Preventive tasks too
    !!task.due_date            // planned manual
  );
}

/* =====================
   TASK TABLE – STATUS PILL (FIXED)
===================== */

function statusPill(task) {
  const st = getDueState(task);

  let cls = "status-pill";
  let txt = "";

  // 1️⃣ DONE
  if (task.status === "Done") {
    cls += " status-done";
    txt = "Done";
  }

  // 2️⃣ OVERDUE
  else if (st === "overdue") {
    cls += " status-overdue";
    txt = "Overdue";
  }

  // 3️⃣ TODAY
  else if (st === "today") {
    cls += " status-today";
    txt = "Today";
  }

  // 4️⃣ DUE SOON
  else if (st === "soon") {
    cls += " status-soon";
    txt = "Due Soon";
  }

  // 5️⃣ PREVENTIVE
  else if (isPreventive(task)) {
    cls += " status-preventive";
    txt = "Preventive";
  }

  // 6️⃣ PLANNED MANUAL
  else if (isPlannedManual(task)) {
    cls += " status-planned";
    txt = "Planned";
  }

  // FALLBACK (safety)
  else {
    cls += " status-unknown";
    txt = task.status || "—";
  }

  return `<span class="${cls}">${txt}</span>`;
}

/* ===========================
GET ASSET SECTIONS (FOR FILTERING)
=============================*/

function getSectionsForAsset(assetId) {
  if (!assetId || !Array.isArray(state.tasksData)) return [];

  const id = Number(assetId);
  const set = new Set();

  state.tasksData.forEach(t => {
    if (
      Number(t.asset_id) === id &&
      t.section &&
      String(t.section).trim() !== ""
    ) {
      set.add(String(t.section).trim());
    }
  });

  return Array.from(set).sort();
}
/* ===========================
GET ASSET UNITS FOR SECTION (FOR FILTERING)
=============================*/

function getUnitsForAssetSection(assetId, section) {
  if (!assetId || !section || !Array.isArray(state.tasksData)) return [];

  const id = Number(assetId);
  const sec = String(section).trim();
  const set = new Set();

  state.tasksData.forEach(t => {
    if (
      Number(t.asset_id) === id &&
      String(t.section || "").trim() === sec &&
      t.unit &&
      String(t.unit).trim() !== ""
    ) {
      set.add(String(t.unit).trim());
    }
  });

  return Array.from(set).sort((a, b) =>
    a.localeCompare(b, "el", { sensitivity: "base" })
  );
}

/* =====================
   FILTERS
===================== */

function buildAssetDropdown() {

  const menu =
    getEl("assetDropdownMenu");

  const btn =
    getEl("assetDropdownBtn");


  if (!menu || !btn) {
    return;
  }


  menu.innerHTML = "";


  const map =
    new Map();


  [...state.tasksData, ...preventivePacksReadyToClose].forEach(t => {

    const assetId =
      Number(t.asset_id);


    if (
      !Number.isInteger(assetId) ||
      assetId <= 0
    ) {
      return;
    }


    if (map.has(assetId)) {
      return;
    }


    map.set(assetId, {

      value:
        String(assetId),

      name:
        String(
          t.asset_name ||
          t.machine_name ||
          ""
        ).trim(),

      serial:
        String(
          t.serial_number ||
          ""
        ).trim(),

      line:
        String(
          t.line_code ||
          t.line_name ||
          ""
        ).trim()

    });

  });


  const assets =
    Array.from(
      map.values()
    );


  /* =====================
     GROUP BY LINE
  ===================== */

  const grouped =
    new Map();


  assets.forEach(asset => {

    const line =
      asset.line ||
      "OTHER";


    if (!grouped.has(line)) {

      grouped.set(
        line,
        []
      );

    }


    grouped
      .get(line)
      .push(asset);

  });


  /* =====================
     SORT LINES
  ===================== */

  const sortedGroups =
    Array.from(
      grouped.entries()
    ).sort(
      ([lineA], [lineB]) =>
        lineA.localeCompare(
          lineB,
          "en",
          {
            numeric: true,
            sensitivity: "base"
          }
        )
    );


  /* =====================
     ALL MACHINES
  ===================== */

  const all =
    document.createElement(
      "div"
    );


  all.className =
    "asset-option active";


  all.textContent =
    "All Machines";


  all.dataset.value =
    "all";


  menu.appendChild(all);


  btn.textContent =
    "All Machines";


  state.activeAssetFilter =
    "all";


  /* =====================
     ASSET OPTIONS
     GROUPED BY LINE
     LINE NAME HIDDEN
  ===================== */

  sortedGroups.forEach(
    ([line, lineAssets], groupIndex) => {

      /* =====================
         SEPARATOR BETWEEN LINES
      ===================== */

      if (groupIndex > 0) {

        const separator =
          document.createElement(
            "div"
          );


        separator.className =
          "asset-line-separator";


        menu.appendChild(
          separator
        );

      }


      /* =====================
         SORT ASSETS WITHIN LINE
      ===================== */

      lineAssets.sort(
        (a, b) => {

          const la =
            `${a.name} ${a.serial}`;

          const lb =
            `${b.name} ${b.serial}`;


          return la.localeCompare(
            lb,
            "el",
            {
              sensitivity:
                "base",

              numeric:
                true
            }
          );

        }
      );


      /* =====================
         RENDER ASSETS
      ===================== */

      lineAssets.forEach(a => {

        const div =
          document.createElement(
            "div"
          );


        div.className =
          "asset-option";


        div.dataset.value =
          a.value;


        div.innerHTML = `
          <div class="asset-option-line">
            <strong>${a.name || "Unnamed Asset"}</strong>
            <span class="asset-option-separator">|</span>
            <span class="asset-option-serial">${a.serial || ""}</span>
          </div>
        `;


        menu.appendChild(
          div
        );

      });

    }
  );

}

/* =====================
   ASSET DROPDOWN (INIT)
===================== */
function initAssetDropdown() {

  const btn =
    document.getElementById(
      "assetDropdownBtn"
    );

  const menu =
    document.getElementById(
      "assetDropdownMenu"
    );


  if (!btn || !menu) return;


  /* =====================
     RESET STATE
  ===================== */

  menu.classList.remove(
    "open"
  );


  /* =====================
     CLEAR OLD HANDLERS
  ===================== */

  btn.onclick = null;
  menu.onclick = null;
  document.onclick = null;


  /* =====================
     TOGGLE DROPDOWN
  ===================== */

  btn.onclick = e => {

    e.preventDefault();
    e.stopPropagation();

    menu.classList.toggle(
      "open"
    );

  };


  /* =====================
     SELECT ASSET
  ===================== */

  menu.onclick = e => {

    const opt =
      e.target.closest(
        ".asset-option"
      );


    if (!opt) return;


    menu
      .querySelectorAll(
        ".asset-option"
      )
      .forEach(o =>
        o.classList.remove(
          "active"
        )
      );


    opt.classList.add(
      "active"
    );


    state.activeAssetFilter =
      opt.dataset.value;


    /* Preserve rich label
       Asset Name + Serial Number
    */

    btn.innerHTML =
      opt.innerHTML;


    menu.classList.remove(
      "open"
    );


    renderTable();

  };


  /* =====================
     CLOSE ON OUTSIDE CLICK
  ===================== */

  document.onclick = () => {

    menu.classList.remove(
      "open"
    );

  };


  console.log(
    "INIT DROPDOWN ✅",
    {
      options:
        menu.querySelectorAll(
          ".asset-option"
        ).length
    }
  );

}

/* =====================
   REUSE PREVIOUS TASK – HELPERS
===================== */

function getSelectedAddTaskAssetModel() {
  const assetId = document.getElementById("nt-asset")?.value;
  if (!assetId || !Array.isArray(state.assetsData)) return null;

  const asset = state.assetsData.find(a =>
    String(a.id) === String(assetId)
  );

  return asset?.model || null;
}

function getCurrentAddTaskSection() {
  const sectionSelect = document.getElementById("nt-section");
  const sectionInput = document.getElementById("nt-section-input");

  if (sectionSelect && sectionSelect.style.display !== "none") {
    return sectionSelect.value?.trim() || "";
  }

  return sectionInput?.value?.trim() || "";
}

function getCurrentAddTaskUnit() {
  const unitSelect = document.getElementById("nt-unit");
  const unitInput = document.getElementById("nt-unit-input");

  if (unitSelect && unitSelect.style.display !== "none") {
    if (unitSelect.value && unitSelect.value !== "__new__") {
      return unitSelect.value.trim();
    }
  }

  return unitInput?.value?.trim() || "";
}

function getReusableTasksForContext() {
  const machineModel = getSelectedAddTaskAssetModel();
  const section = getCurrentAddTaskSection();
  const unit = getCurrentAddTaskUnit();

  if (!machineModel || !section || !unit) return [];
  if (!Array.isArray(state.executionsData)) return [];

  const map = new Map();

  state.executionsData.forEach(e => {
    const sameMachine =
      String(e.machine || e.machine_name || e.asset_model || "").trim() === String(machineModel).trim();

    const sameSection =
      String(e.section || "").trim() === String(section).trim();

    const sameUnit =
      String(e.unit || "").trim() === String(unit).trim();

    if (!sameMachine || !sameSection || !sameUnit) return;
    if (!e.task || !String(e.task).trim()) return;

    const key = [
      e.task,
      e.type || "",
      e.section || "",
      e.unit || ""
    ].join("||");

    if (!map.has(key)) {
      map.set(key, {
        task: e.task,
        type: e.type || "",
        notes: e.notes || "",
        duration_min: e.duration_min ?? e.duration_minutes ?? "",
        last_used: e.executed_at || null
      });
      return;
    }

    const existing = map.get(key);

    if (
      e.executed_at &&
      (!existing.last_used || new Date(e.executed_at) > new Date(existing.last_used))
    ) {
      existing.last_used = e.executed_at;
      existing.notes = e.notes || existing.notes;
      existing.duration_min = e.duration_min ?? e.duration_minutes ?? existing.duration_min;
    }
  });

  return Array.from(map.values())
    .sort((a, b) => new Date(b.last_used || 0) - new Date(a.last_used || 0));
}

/* =====================
    REFRESH REUSE TASK DROPDOWN BASED ON CURRENT CONTEXT
===================== */

function refreshReuseTaskDropdown() {
  const block = document.getElementById("reuseTaskBlock");
  const select = document.getElementById("nt-reuse-task");

  if (!block || !select) return;

  const reusable = getReusableTasksForContext();

  select.innerHTML = `<option value="">Select previous task...</option>`;

  if (reusable.length === 0) {
    block.style.display = "none";
    return;
  }

  reusable.forEach((r, index) => {
    const opt = document.createElement("option");
    opt.value = String(index);
    opt.textContent = r.type
      ? `${r.task} — ${r.type}`
      : r.task;

    opt.dataset.task = r.task || "";
    opt.dataset.type = r.type || "";
    opt.dataset.notes = r.notes || "";
    opt.dataset.duration = r.duration_min || "";

    select.appendChild(opt);
  });

  block.style.display = "block";
}

/* =====================
   KPIs
===================== */

function updateKpis() {
  let overdue = 0, soon = 0, done = 0;

  state.tasksData.forEach(t => {
    if (t.status === "Done") return done++;
    const st = getDueState(t);
    if (st === "overdue") overdue++;
    if (st === "soon") soon++;
  });

  getEl("kpiTotal").textContent = state.tasksData.length;
  getEl("kpiOverdue").textContent = overdue;
  getEl("kpiSoon").textContent = soon;
  getEl("kpiDone").textContent = done;
}

/* =====================
   POPULATE ADD TASK LINES
===================== */
function populateAddTaskLines() {
  const sel = document.getElementById("nt-line");
  if (!sel) return;

  sel.innerHTML = `<option value="">Select Line</option>`;

  if (!Array.isArray(state.assetsData)) return;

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

function populateUnitsForSection(assetId, section) {

const unitSelect = document.getElementById("nt-unit");
const unitInput = document.getElementById("nt-unit-input");

if (!unitSelect || !unitInput) return;

unitSelect.innerHTML = "";

const units = getUnitsForAssetSection(assetId, section);

if (units.length > 0) {
    unitSelect.innerHTML =
    `<option value="">Select unit</option>` +
    units.map(u => `<option value="${u}">${u}</option>`).join("") +
    `<option value="__new__">➕ New unit</option>`;
    unitSelect.style.display = "block";
    unitInput.style.display = "none";
    unitInput.value = "";
    } else {
    unitSelect.style.display = "none";
    unitInput.style.display = "block";
    unitInput.value = "";
    }
}

function resetAddTaskAssetContext() {
  const lineSel = document.getElementById("nt-line");
  const assetSel = document.getElementById("nt-asset");

  if (!lineSel || !assetSel) return;

  // Enable dropdowns
  lineSel.disabled = false;
  assetSel.disabled = false;

  // Remove visual lock (if used)
  lineSel.classList.remove("locked");
  assetSel.classList.remove("locked");
}

/* =====================
   RESET ADD TASK FORM TO DEFAULT STATE
===================== */

function resetAddTaskForm() {
  resetSectionLockState();

  state.taskTypeTouchedManually = false;

  document
    .querySelectorAll("#addTaskModal input, #addTaskModal textarea, #addTaskModal select")
    .forEach(el => {
      el.value = "";
      el.disabled = false;
      el.classList.remove("locked");
    });

  const typeSelect = document.getElementById("taskPlannedType");
  if (typeSelect) {
    const completedCheckbox=document.getElementById("nt-record-completed");
    if(completedCheckbox)completedCheckbox.checked=false;
    typeSelect.value = "planned";
    applyAddTaskTypeUI(true);
  }

  const assetSel = document.getElementById("nt-asset");
  if (assetSel) {
    assetSel.innerHTML = `<option value="">Select Asset</option>`;
    assetSel.disabled = true;
  }

  const sectionSelect = document.getElementById("nt-section");
  const sectionInput = document.getElementById("nt-section-input");

  if (sectionSelect) {
    sectionSelect.innerHTML = "";
    sectionSelect.style.display = "none";
  }

  if (sectionInput) {
    sectionInput.value = "";
    sectionInput.style.display = "block";
  }

  const unitSelect = document.getElementById("nt-unit");
  const unitInput = document.getElementById("nt-unit-input");

  if (unitSelect) {
    unitSelect.innerHTML = `<option value="">Select Unit</option>`;
    unitSelect.style.display = "none";
  }

  if (unitInput) {
    unitInput.value = "";
    unitInput.style.display = "block";
  }

  const addOverlay = document.getElementById("addTaskOverlay");
  if (addOverlay) {
    addOverlay.style.zIndex = "";
  }
}

function resetSectionLockState() {
  const sectionSelect = document.getElementById("nt-section");
  const sectionInput  = document.getElementById("nt-section-input");

  if (sectionSelect) {
    sectionSelect.disabled = false;
    sectionSelect.classList.remove("locked");
  }

  if (sectionInput) {
    sectionInput.disabled = false;
    sectionInput.classList.remove("locked");
  }

  // reset follow-up flags
  state.lockSectionOnce = false;
  state.followUpSectionValue = null;
}

// ============================================================
// CLOSE TASK VIEW
//
// Κλείνει το Task Details.
//
// Αν το Task άνοιξε από:
// - Breakdown Detail → επιστρέφει στο ίδιο BD Detail
// - Scheduled Maintenance Detail → επιστρέφει στο ίδιο SM Detail
//
// Αν το Task άνοιξε πάνω από Asset View:
// - αφαιρεί το blur / dim από το Asset View
//
// Δεν γίνεται reload του Detail.
// Απλώς ξαναεμφανίζεται το overlay που ήταν από κάτω.
// ============================================================

function closeTaskView() {

  // ==========================================================
  // CLOSE TASK DETAILS
  // ==========================================================

  const taskOverlay =
    document.getElementById(
      "taskViewOverlay"
    );

  if (taskOverlay) {
    taskOverlay.style.display = "none";
  }


  // ==========================================================
  // RESTORE ASSET VIEW BACKGROUND
  //
  // Αν το Task Details είχε ανοίξει πάνω από Asset View,
  // αφαιρούμε το blur / dim και το Asset View
  // επιστρέφει αμέσως στην κανονική του εμφάνιση.
  // ==========================================================

  const assetOverlay =
    document.getElementById(
      "assetViewOverlay"
    );

  if (assetOverlay) {

    assetOverlay.classList.remove(
      "task-details-background-focus"
    );

  }


  // ==========================================================
  // RETURN TO BREAKDOWN DETAIL
  // ==========================================================

  if (
    taskViewOrigin === "breakdown"
  ) {

    const bdOverlay =
      document.getElementById(
        "breakdownDetailOverlay"
      );

    if (bdOverlay) {
      bdOverlay.style.display = "flex";
    }

  }


  // ==========================================================
  // RETURN TO SCHEDULED MAINTENANCE DETAIL
  // ==========================================================

  if (
    taskViewOrigin ===
    "scheduled-maintenance"
  ) {

    const smOverlay =
      document.getElementById(
        "scheduledMaintenanceDetailOverlay"
      );

    if (smOverlay) {
      smOverlay.style.display = "flex";
    }

  }


  // ==========================================================
  // RESET ORIGIN
  //
  // Καθαρίζουμε το origin αφού ολοκληρωθεί η επιστροφή.
  // ==========================================================

  taskViewOrigin = null;
}

// =====================
// TASK EDITING (COLLAPSE / EXPAND) — SAFE
// =====================

function enableTaskEdit() {
  if (!state.currentViewedTask) return;

  const t = state.currentViewedTask;

  // Fill edit fields (guarded)
  const descEl = document.getElementById("edit-task-desc");
  if (descEl) descEl.value = t.task || "";

  const typeEl = document.getElementById("edit-task-type");
  if (typeEl) typeEl.value = t.type || "";

  const impactEl = document.getElementById("edit-task-impact");
  if (impactEl) {
    impactEl.value = t.impact || "normal";
  }

  const secEl = document.getElementById("edit-task-section");
  if (secEl) secEl.value = t.section || "";

  const unitEl = document.getElementById("edit-task-unit");
  if (unitEl) unitEl.value = t.unit || "";

  const dueEl = document.getElementById("edit-task-due");
  if (dueEl) dueEl.value = t.due_date ? String(t.due_date).split("T")[0] : "";

  const notesEl = document.getElementById("edit-task-notes");
  if (notesEl) notesEl.value = t.notes || "";

  // Show edit area
  const editArea = document.getElementById("taskEditArea");
  if (editArea) editArea.style.display = "block";

  // (Optional) scroll into view (safe)
  if (editArea && editArea.scrollIntoView) {
    editArea.scrollIntoView({ block: "start" });
  }

  // Hide edit button while editing
  const editBtn = document.getElementById("editTaskBtn");
  if (editBtn) editBtn.style.display = "none";
}

function cancelTaskEdit() {
  const editArea = document.getElementById("taskEditArea");
  if (editArea) editArea.style.display = "none";

  // Show Edit button again (only if allowed)
  const editBtn = document.getElementById("editTaskBtn");
  if (editBtn && state.currentViewedTask && canEditTask(state.currentViewedTask)) {
    editBtn.style.display = "inline-flex";
  }
}

// =====================
// SAVE TASK EDIT (PUT – METADATA ONLY)
// =====================

async function saveTaskEdit() {
  if (!state.currentViewedTask) return;

  // 🔒 Safety check
  if (!canEditTask(state.currentViewedTask)) {
    alert("This task cannot be edited");
    return;
  }

  const payload = {
    task: document.getElementById("edit-task-desc")?.value?.trim(),
    type: document.getElementById("edit-task-type")?.value || null,

    // 🔹 Impact classification
    impact:
      document.getElementById("edit-task-impact")?.value || "normal",

    section: document.getElementById("edit-task-section")?.value || null,
    unit: document.getElementById("edit-task-unit")?.value || null,
    due_date: document.getElementById("edit-task-due")?.value || null,
    notes: document.getElementById("edit-task-notes")?.value || null
  };

  // 🔒 Validation
  if (!payload.task) {
    alert("Task description is required");
    return;
  }

  try {
    const res = await fetch(
      `${API}/tasks/${state.currentViewedTask.id}`,
      {
        method: "PUT", // 👈 KEEP — existing backend flow
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      }
    );

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Update failed");
    }

    // success
    state.currentViewedTask = null;

    // Close modal
    closeTaskView();

    // Refresh tasks list
    await loadTasks();

  } catch (err) {
    console.error("SAVE TASK EDIT ERROR:", err);
    alert(err.message);
  }
}

// =====================
// CONFIRM + SOFT DELETE TASK
// =====================

async function confirmDeleteTask() {
  if (!state.currentViewedTask) return;

  const ok = confirm(
    "Are you sure you want to cancel this planned task?\nThis action cannot be undone."
  );

  if (!ok) return;

  try {
    const res = await fetch(
      `${API}/tasks/${state.currentViewedTask.id}`,
      { method: "DELETE" }
    );

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Delete failed");
    }

    state.currentViewedTask = null;

    closeTaskView();

    if (
      state.currentAssetSerial &&
      typeof refreshAssetView === "function"
    ) {
      // Asset View open → refreshAssetView handles task/history reload
      await refreshAssetView();
    } else {
      // Normal Tasks view → only tasks need refresh
      await loadTasks();
    }

  } catch (err) {
    console.error("DELETE TASK ERROR:", err);
    alert(err.message);
  }
}

// ============================================================
// VIEW TASK MODAL
//
// NORMAL FLOW:
// 1. Προσπαθεί να βρει το Task στο global state.tasksData.
//
// BREAKDOWN FLOW:
// 2. Αν δεν υπάρχει εκεί, το αναζητά στα currentBreakdownTasks.
//
// SCHEDULED MAINTENANCE FLOW:
// 3. Αν δεν υπάρχει ούτε εκεί, το αναζητά στα
//    currentScheduledMaintenanceTasks.
//
// Δεν αλλάζει καμία άλλη υπάρχουσα λειτουργία.
// ============================================================

function viewTask(taskId) {
  if (isShiftForeman()) return;

  const id =
    Number(taskId);


  // ==========================================================
  // FIND TASK — NORMAL TASK LIST
  //
  // Πρώτα ψάχνουμε στο κανονικό global Tasks state.
  // ==========================================================

  let task =
    Array.isArray(state.tasksData)
      ? state.tasksData.find(
          t => Number(t.id) === id
        )
      : null;


  // ==========================================================
  // FIND TASK — BREAKDOWN FALLBACK
  //
  // Αν δεν βρεθεί στο global state,
  // ψάχνουμε στα Tasks του ανοιχτού Breakdown.
  // ==========================================================

  if (
    !task &&
    Array.isArray(currentBreakdownTasks)
  ) {

    task =
      currentBreakdownTasks.find(
        t => Number(t.id) === id
      );

  }


  // ==========================================================
  // FIND TASK — SCHEDULED MAINTENANCE FALLBACK
  //
  // Αν δεν βρεθεί ούτε στα Breakdown Tasks,
  // ψάχνουμε στα Tasks του ανοιχτού SM Detail.
  // ==========================================================

  if (
    !task &&
    Array.isArray(
      currentScheduledMaintenanceTasks
    )
  ) {

    task =
      currentScheduledMaintenanceTasks.find(
        t => Number(t.id) === id
      );

  }


  // ==========================================================
  // TASK NOT FOUND
  //
  // Δεν συνεχίζουμε αν το Task δεν υπάρχει σε κανένα source.
  // ==========================================================

  if (!task) {

    console.error(
      "VIEW TASK — task not found:",
      id
    );

    return;
  }


  // ==========================================================
  // BREAKDOWN ASSET CONTEXT FALLBACK
  //
  // Τα Tasks που φορτώνονται μέσα από Breakdown Detail
  // μπορεί να μην έχουν machine_name / serial_number / line_code.
  //
  // Συμπληρώνουμε ΜΟΝΟ display fields από το currentBreakdown.
  // ==========================================================

  if (
    taskViewOrigin === "breakdown"
  ) {

    task = {
      ...task,

      machine_name:
        task.machine_name ||
        currentBreakdown?.asset_model ||
        "-",

      serial_number:
        task.serial_number ||
        currentBreakdown?.asset_serial ||
        "",

      line_code:
        task.line_code ||
        currentBreakdown?.line_name ||
        ""
    };

  }


  // ==========================================================
  // SCHEDULED MAINTENANCE ASSET CONTEXT FALLBACK
  //
  // Τα SM Tasks μπορεί επίσης να μην έχουν
  // machine_name / serial_number / line_code.
  //
  // Συμπληρώνουμε ΜΟΝΟ display fields από το ανοιχτό SM.
  // ==========================================================

  if (
    taskViewOrigin ===
    "scheduled-maintenance"
  ) {

    task = {
      ...task,

      machine_name:
        task.machine_name ||
        currentScheduledMaintenance?.asset_model ||
        "-",

      serial_number:
        task.serial_number ||
        currentScheduledMaintenance?.asset_serial ||
        "",

      line_code:
        task.line_code ||
        currentScheduledMaintenance?.line_name ||
        ""
    };

  }


  const el =
    document.getElementById(
      "taskViewContent"
    );

  // Presentation only. Reset on each view because the dialog is reused.
  el.dataset.workType = Number(task.breakdown_id) > 0 ? "bd"
    : Number(task.scheduled_maintenance_id) > 0 ? "sm"
    : isPreventive(task) ? "preventive"
    : isPlannedManual(task) ? "planned" : "other";
  el.dataset.taskStatus = task.status || "";


  // =====================
  // PRINT BUTTON
  // =====================

  const printBtn =
    document.getElementById(
      "printTaskBtn"
    );

  if (printBtn) {

    printBtn.style.display =
      "inline-flex";

    printBtn.onclick =
      () => printTask(task.id);

  }


  el.innerHTML = `

<!-- =====================
     TECHNICAL TASK VIEW
===================== -->

  <!-- ASSET CONTEXT -->
  <div class="task-view-asset tech">

    <div class="asset-main">
      🏭 ${task.machine_name}
    </div>

    <div class="asset-sub">
      ${task.serial_number ? `SN: ${task.serial_number}` : ""}
      • Line ${task.line_code}
    </div>

  </div>


  <!-- WORK ORDER TITLE -->
  <div class="task-view-title tech">
    ${task.task}
  </div>


  <div
    style="
      margin-top:4px;
      font-size:12px;
      color:#8b949e;
      font-weight:500;
    "
  >
    Task ID: ${task.id}
  </div>


  <!-- STATUS / TYPE / IMPACT -->
  <div class="task-view-meta tech">

    <span class="badge badge-type">
      ${isPreventivePackageTask(task) ? "Preventive" : (task.type || "Maintenance Task")}
    </span>

    <span class="badge badge-status">
      ${task.status}
    </span>

    ${renderImpactBadge(task.impact)}

    ${
      task.due_date
        ? `
          <span class="badge badge-date">
            Due: ${formatDate(task.due_date)}
          </span>
        `
        : ""
    }

  </div>


  <!-- TECHNICAL DETAILS -->
  <div class="task-view-details tech">

    <div>
      <label>Section</label>
      <div>${task.section || "-"}</div>
    </div>

    <div>
      <label>Unit</label>
      <div>${task.unit || "-"}</div>
    </div>

    <div>
      <label>Maintenance Type</label>

      <div>
        ${getMaintenanceTypeLabel(task)}
      </div>
    </div>

    <div>
      <label>Frequency</label>

      <div>
        ${
          getTaskFrequencyLabel(task)
        }
      </div>
    </div>

    <div>
      <label>Estimated Duration</label>

      <div>
        ${
          task.duration_min
            ? task.duration_min + " min"
            : "-"
        }
      </div>
    </div>

  </div>


  <!-- NOTES -->
  ${
    task.notes
      ? `
        <div class="task-view-notes tech">

          <label>Notes</label>

          <div>
            ${task.notes}
          </div>

        </div>
      `
      : ""
  }


  <!-- COMPLETION INFO -->
  ${
    task.status === "Done"
      ? `
        <div class="task-view-completed tech">

          ✔ Completed
          <br>

          <span>
            Executed by
            <strong>
              ${task.completed_by || "-"}
            </strong>
          </span>

          <span>
            • ${
              task.completed_at
                ? formatDate(
                    task.completed_at
                  )
                : ""
            }
          </span>

        </div>
      `
      : ""
  }

`;


  // =====================
  // OPEN TASK VIEW
  // =====================

  document
    .getElementById(
      "taskViewOverlay"
    )
    .style.display =
      "flex";
  /* Asset View → blur background while Task Details is open */
  enableAssetViewTaskFocus();

  // =====================
  // EDIT / DONE / DELETE
  // =====================

  state.currentViewedTask =
    task;


  const doneBtn =
    document.getElementById(
      "taskViewDoneBtn"
    );


  if (
    doneBtn &&
    task.status !== "Done"
  ) {

    doneBtn.style.display =
      "inline-flex";

  } else if (doneBtn) {

    doneBtn.style.display =
      "none";

  }


  const editBtn =
    document.getElementById(
      "editTaskBtn"
    );

  const deleteBtn =
    document.getElementById(
      "deleteTaskBtn"
    );

  const editArea =
    document.getElementById(
      "taskEditArea"
    );


  if (
    canEditTask(task)
  ) {

    editBtn.style.display =
      "inline-flex";

    deleteBtn.style.display =
      "inline-flex";

    editArea.style.display =
      "none";

  } else {

    editBtn.style.display =
      "none";

    deleteBtn.style.display =
      "none";

    editArea.style.display =
      "none";

  }


  // =====================
  // FOLLOW-UP BUTTON
  // =====================

  const followupBtn =
    document.getElementById(
      "createFollowupTaskBtn"
    );


  if (
    followupBtn &&
    hasRole(
      "planner",
      "admin"
    ) &&
    task.status !== "Done" &&
    (
      isPreventive(task) ||
      isPlannedManual(task)
    )
  ) {

    followupBtn.style.display =
      "inline-flex";

  } else if (followupBtn) {

    followupBtn.style.display =
      "none";

  }


  /* =====================================================
     LOAD TASK ATTACHMENTS

     First load existing generic Task attachments.
     Then append shared Preventive attachments if applicable.

     Sequential loading avoids one loader clearing
     the results of the other.
  ===================================================== */

  loadTaskAttachments(
    task.id
  )
    .then(
      async () => {

        if (
          isPreventive(task) &&
          task.has_preventive_attachments === true
        ) {

          await loadPreventiveTaskAttachments(
            task.id
          );

        }

      }
    )
    .catch(
      err => {

        console.error(
          "TASK ATTACHMENT VIEW ERROR:",
          err
        );

      }
    );

}

/* =========================================================
   TASK DETAILS — ASSET VIEW BACKGROUND FOCUS

   Adds / removes blur only when Asset View is open.
========================================================= */

function enableAssetViewTaskFocus() {

  const assetOverlay =
    document.getElementById(
      "assetViewOverlay"
    );


  if (
    assetOverlay &&
    assetOverlay.style.display !== "none"
  ) {

    assetOverlay.classList.add(
      "task-details-background-focus"
    );

  }

}

function disableAssetViewTaskFocus() {

  const assetOverlay =
    document.getElementById(
      "assetViewOverlay"
    );


  assetOverlay?.classList.remove(
    "task-details-background-focus"
  );

}

/* =========================================================
   BUILD TASK ROW — MAIN TASKS TABLE

   Creates one row in the central Tasks table.

   RESPONSIBILITIES
   ---------------------------------------------------------
   1. Display Asset, Section, Unit and Task information.
   2. Identify the parent maintenance incident:
      - BD-xxxxx → Breakdown / Restoration Task
      - SM-xxxxx → Scheduled Maintenance / Planned Task
      - MR-xxxxx → Task created from Maintenance Report
   3. Apply the appropriate task row styling.
   4. Display task type, due/completion date and status.
   5. Provide the existing View and Complete actions.

   TASK CLASSIFICATION
   ---------------------------------------------------------
   Restoration:
     Linked to a Breakdown through breakdown_id.
     Displays "Restoration" and clickable BD reference.

   Scheduled Maintenance:
     Linked to an SM through scheduled_maintenance_id.
     Remains a normal Planned Task.
     Displays "Planned" and clickable SM reference.

   Preventive:
     Recurring task with frequency_hours > 0.

   Other Tasks:
     Follow the existing Planned / Unplanned classification.

   IMPORTANT
   ---------------------------------------------------------
   - This function only renders the task row.
   - It does not create, update or complete Tasks.
   - BD and SM references are independent.
   - MR is a source reference only.
   - SM Tasks do not create Breakdown downtime.
   - Completion uses the existing askTechnician() flow.
========================================================= */

function buildRow(task) {

  /* =====================
     ROW + SEARCH CONTEXT
  ===================== */

  const isIdle =
    !!task.asset_idle_since;


  const tr =
    document.createElement(
      "tr"
    );


  const q =
    document.getElementById(
      "taskSearch"
    )?.value || "";


  /* =====================
     BREAKDOWN / RESTORATION

     A Restoration Task is linked to
     its parent Breakdown incident.
  ===================== */

  const isRestoration =
    Number(
      task.breakdown_id
    ) > 0;


  /* =====================
     BREAKDOWN REFERENCE

     Click opens the existing Breakdown Detail view.

     stopPropagation prevents any parent row/action
     click from firing at the same time.
  ===================== */

  const breakdownCode =
    isRestoration
      ? `
          <div
            class="task-breakdown-parent clickable-incident-reference"
            title="Open Breakdown details"
            onclick="
              event.stopPropagation();
              openBreakdownDetail(${Number(task.breakdown_id)});
            "
          >
            BD-${String(
              task.breakdown_id
            ).padStart(
              5,
              "0"
            )}
          </div>
        `
      : "";


  /* =====================
     SCHEDULED MAINTENANCE

     An SM Task remains a normal Planned Task.

     Its scheduled_maintenance_id identifies
     the parent Scheduled Maintenance incident.
  ===================== */

  const smId =
    Number(
      task.scheduled_maintenance_id
    );


  const isSmTask =
    Number.isInteger(
      smId
    ) &&
    smId > 0;


  /* =====================
     SCHEDULED MAINTENANCE REFERENCE

     Click opens the existing Scheduled Maintenance
     Detail view.

     stopPropagation prevents any parent row/action
     click from firing at the same time.
  ===================== */

  const smCode =
    isSmTask
      ? `
          <div
            class="task-sm-parent clickable-incident-reference"
            title="Open Scheduled Maintenance details"
            onclick="
              event.stopPropagation();
              openScheduledMaintenanceDetail(${smId});
            "
          >
            SM-${String(
              smId
            ).padStart(
              5,
              "0"
            )}
          </div>
        `
      : "";


  /* =====================
     TASK ROW CLASSIFICATION

     Priority:
     1. Breakdown / Restoration
     2. Scheduled Maintenance
     3. Recurring Preventive
     4. Existing manual Task classification

     SM Tasks retain Planned styling
     even after completion.
  ===================== */

  let rowClass =
    "";


  /* =====================
     BREAKDOWN / RESTORATION
  ===================== */

  if (
    isRestoration
  ) {

    rowClass =
      "task-restoration";

  }


  /* =====================
     SCHEDULED MAINTENANCE
  ===================== */

  else if (
    isSmTask
  ) {

    rowClass =
      "task-planned-manual";

  }


  /* =====================
     RECURRING PREVENTIVE
  ===================== */

  else if (
    isPreventive(task)
  ) {

    rowClass =
      "task-preventive";

  }


  /* =====================
     LEGACY UNPLANNED /
     COMPLETED MANUAL
  ===================== */

  else if (
    task.is_planned === false ||
    task.status === "Done"
  ) {

    rowClass =
      "task-unplanned";

  }


  /* =====================
     PLANNED MANUAL
  ===================== */

  else {

    rowClass =
      "task-planned-manual";

  }


  tr.classList.add(
    rowClass
  );


  /* =====================
     TASK TYPE DISPLAY

     Breakdown:
       Restoration + clickable BD-xxxxx

     Scheduled Maintenance:
       Planned + clickable SM-xxxxx

     Other Tasks:
       Existing Task type
  ===================== */

  const typeHtml =
    isRestoration
      ? `
          <div class="task-restoration-type">
            Restoration
          </div>

          ${breakdownCode}
        `
      : isSmTask
        ? `
            <div>
              Planned
            </div>

            ${smCode}
          `
        : (
            task.type
              ? highlight(
                  task.type,
                  q
                )
              : "-"
          );


  /* =====================
     MAINTENANCE REPORT SOURCE

     If this Task was created from a Maintenance Report,
     prepare a clickable MR-xxxxx source badge.

     Clicking the badge opens the shared
     Maintenance Report Detail modal.

     The backend provides:
     - maintenance_report_id
     - maintenance_report_code
  ===================== */

  const maintenanceReportBadgeHtml =
    task.maintenance_report_code &&
    Number(
      task.maintenance_report_id
    ) > 0
      ? `
          <span
            class="task-mr-source-badge clickable-incident-reference"
            title="Open Maintenance Report ${task.maintenance_report_code}"
            onclick="
              event.stopPropagation();
              openMaintenanceReportDetail(
                ${Number(task.maintenance_report_id)}
              );
            "
          >
            ${task.maintenance_report_code}
          </span>
        `
      : "";

  /* =====================
    PREVENTIVE ATTACHMENT BADGE

    Shown only when the backend reports
    shared Preventive attachments for this Task.
  ===================== */

  const preventiveAttachmentBadgeHtml =
    task.has_preventive_attachments === true
      ? `
          <span
            class="badge badge-attachment"
            title="Preventive attachment available"
            style="
              margin-left:6px;
              font-size:11px;
              opacity:.85;
            "
          >
            📎
          </span>
        `
      : "";

  /* =====================
     TASK ROW HTML
  ===================== */

  tr.innerHTML = `

    <!-- =====================
         MACHINE / ASSET
    ===================== -->

    <td class="machine-cell">

      <div
        class="machine-name clickable"
        onclick="openAssetViewBySerial('${task.serial_number}')"
        title="Open asset view"
      >

        ${highlight(
          task.machine_name || "",
          q
        )}

        ${
          isIdle
            ? `
              <span class="task-idle-badge">
                Idle
              </span>
            `
            : ""
        }

      </div>


      ${
        task.serial_number
          ? `
            <div
              class="machine-sn clickable"
              onclick="openAssetViewBySerial('${task.serial_number}')"
              title="Open asset view"
            >

              <small>
                ${highlight(
                  task.serial_number,
                  q
                )}
              </small>

            </div>
          `
          : ""
      }

    </td>


    <!-- =====================
         SECTION
    ===================== -->

    <td>

      ${
        task.section
          ? highlight(
              task.section,
              q
            )
          : "-"
      }

    </td>


    <!-- =====================
         UNIT
    ===================== -->

    <td>

      ${
        task.unit
          ? highlight(
              task.unit,
              q
            )
          : "-"
      }

    </td>


    <!-- =====================
         TASK DESCRIPTION

         Displays:
         - Task description
         - Clickable MR source badge, when applicable
         - Safety / Quality impact badge
    ===================== -->

    <td>

    <!-- =====================
      TASK TEXT
      + Preventive attachment badge
    ===================== -->

    <div class="task-row-title-clamp">

      ${highlight(
        task.task || "",
        q
      )}

      ${preventiveAttachmentBadgeHtml}

    </div>

      <!-- =====================
           MAINTENANCE REPORT SOURCE
      ===================== -->

      ${maintenanceReportBadgeHtml}


      <!-- =====================
           SAFETY / QUALITY IMPACT
      ===================== -->

      ${renderImpactBadge(
        task.impact
      )}

    </td>

    <!-- =====================
         TASK TYPE + PARENT INCIDENT

         BD → Restoration + BD reference
         SM → Planned + SM reference
    ===================== -->

    <td>

      ${typeHtml}

    </td>


    <!-- =====================
         DATE

         Done Tasks:
           Actual completion date

         Open Tasks:
           Planned due date
    ===================== -->

    <td>

      ${
        task.status === "Done"
          ? "Completed: " +
            formatDate(
              task.completed_at
            )
          : formatDate(
              task.due_date
            )
      }

    </td>


    <!-- =====================
         TASK STATUS
    ===================== -->

    <td>

      ${statusPill(
        task
      )}

    </td>


    <!-- =====================
         TASK ACTIONS

         View:
           Existing Task Detail

         Complete:
           Existing technician / completion flow
    ===================== -->

    <td>

      <div class="history-action-group">

        <!-- =====================
             VIEW TASK
        ===================== -->

        <button
          class="btn-icon btn-view"
          title="View task details"
          onclick="viewTask(${task.id})"
        >
          👁
        </button>


        <!-- =====================
             COMPLETE TASK
        ===================== -->

        ${
          task.status !== "Done"
            ? `
              <button
                class="btn-icon btn-done"
                title="Mark task as completed"
                onclick="askTechnician(${task.id})"
              >
                ✔
              </button>
            `
            : ""
        }

      </div>

    </td>

  `;


  /* =====================
     RETURN COMPLETED ROW
  ===================== */

  const taskTitle = tr.querySelector(".task-row-title-clamp");
  if (taskTitle) taskTitle.title = task.task || "";
  return tr;

}

// =====================
// RENDER TASKS TABLE (WITH FILTERS)
// =====================

async function showClosedPreventiveVisitUndo(dialog,visitId,code){
 if(dialog.dataset.uploading==='true')return;
 dialog.querySelector('.pp-closed-undo-panel')?.remove();
 const panel=document.createElement('section');panel.className='pp-closed-undo-panel';panel.setAttribute('aria-label','Undo closed package visit');
 const heading=document.createElement('h4');heading.textContent='Επαναφορά κλειστής επίσκεψης';const message=document.createElement('p');message.setAttribute('role','status');message.textContent='Έλεγχος επίσκεψης και επόμενου κύκλου…';panel.append(heading,message);dialog.querySelector('.pp-detail-body').append(panel);
 try{
  const viewer=localStorage.getItem(TECHNICIAN_ID_STORAGE_KEY);
  const response=await fetch('/preventive-package-visits/'+encodeURIComponent(visitId)+'/undo-preview?technician_id='+encodeURIComponent(viewer),{cache:'no-store'});
  const plan=await response.json().catch(()=>({}));if(!response.ok)throw Error(plan.error||'Preview failed.');if(!dialog.isConnected||!dialog.open||!panel.isConnected)return;
  if(!plan.allowed){message.textContent=plan.reason||'Απαιτείται χειροκίνητος έλεγχος.';return;}
  message.textContent='Visit #'+plan.visit_id+': '+plan.task_ids.length+' εργασίες επιστρέφουν σε Planned στην αρχική προθεσμία '+plan.cycle_due_date+'. Αναιρούνται '+plan.execution_ids.length+' εκτελέσεις. Αφαιρείται μόνο η ανέγγιχτη επόμενη Visit #'+plan.next_visit_id+' ('+plan.next_task_ids.length+' εργασίες). Αποθηκεύεται πλήρες backup.'+'\nTask IDs: '+plan.task_ids.join(', ')+'\nExecution IDs: '+plan.execution_ids.join(', ')+'\nNext visit tasks: '+plan.next_task_ids.join(', ')+' · Cycle: '+(plan.next_cycle_due_date||'—');
  const form=document.createElement('form');form.innerHTML='<label>Αιτία επαναφοράς<textarea name="reason" rows="2" minlength="3" maxlength="1000" required></textarea></label><label>Admin password<input name="admin_password" type="password" autocomplete="off" required></label><div class="pp-closed-undo-actions"><button type="submit" class="btn-secondary pp-closed-undo-confirm">Επιβεβαίωση Undo Visit</button><button type="button" class="btn-secondary pp-closed-undo-cancel">Ακύρωση</button></div>';
  panel.append(form);form.querySelector('.pp-closed-undo-cancel').onclick=()=>{if(dialog.dataset.uploading!=='true')panel.remove();};
  const requestId=crypto.randomUUID();
  form.onsubmit=async event=>{
   event.preventDefault();if(dialog.dataset.uploading==='true'||!form.reportValidity())return;
   const controls=[...dialog.querySelectorAll('button,input,select,textarea')].map(control=>[control,control.disabled]);dialog.dataset.uploading='true';for(const [control]of controls)control.disabled=true;message.textContent='Επαναφορά επίσκεψης…';let saved=false,auditId='';
   try{
    const result=await fetch('/preventive-package-visits/'+encodeURIComponent(visitId)+'/undo-visit?technician_id='+encodeURIComponent(viewer),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:requestId,token:plan.token,reason:form.elements.reason.value.trim(),admin_password:form.elements.admin_password.value})});
    const data=await result.json().catch(()=>({}));if(!result.ok)throw Error(data.error||'Undo failed.');saved=true;auditId=data.audit_id;form.elements.admin_password.value='';message.textContent='Η επίσκεψη επανήλθε. Backup ID: '+auditId;
   }catch(error){message.textContent=error.message;}
   finally{dialog.dataset.uploading='false';for(const [control,disabled]of controls)control.disabled=disabled;}
   if(!saved)return;
   await Promise.allSettled([loadTasks(),loadHistory(),loadCompletedKpi()]);
   if(state.currentAssetSerial&&typeof buildAssetViewData==='function'){
    buildAssetViewData(state.currentAssetSerial);const overlay=document.getElementById('assetViewOverlay');
    if(overlay&&overlay.style.display!=='none'){const historyVisible=document.querySelector('.asset-history-table')?.style.display!=='none';if(historyVisible)renderAssetHistoryTable(state.assetHistoryTasks);else renderAssetTasksTable(state.assetActiveTasks);}
   }
   await openPreventivePackDetail(visitId,code);
   const current=document.querySelector('dialog.preventive-pack-detail');if(current){const note=document.createElement('p');note.className='pp-closed-undo-receipt';note.textContent='Undo ολοκληρώθηκε · Backup ID: '+auditId;current.querySelector('.pp-detail-body').append(note);}
  };
 }catch(error){if(panel.isConnected)message.textContent=error.message;}
}

async function openPreventivePackDetail(visitId, code) {
  if (isShiftForeman()) return;
  const previous = document.querySelector("dialog.preventive-pack-detail");
  if (previous?.dataset.uploading === "true") { previous.focus(); return; }
  if (previous) { previous.close(); previous.remove(); }
  const dialog = document.createElement("dialog");
  dialog.className = "preventive-pack-detail";
  dialog.setAttribute("aria-labelledby", "preventivePackDetailTitle");
  dialog.innerHTML = `
    <header class="pp-detail-header">
      <div class="pp-detail-topline"><span class="pp-detail-code"></span><span class="pp-detail-lifecycle"></span></div>
      <h3 id="preventivePackDetailTitle">Preventive Pack</h3>
      <button type="button" class="pp-detail-close" aria-label="Κλείσιμο">×</button>
    </header>
    <div class="pp-detail-body">
      <div class="pp-detail-fields" hidden>
        <div class="pp-detail-field"><span>Asset</span><strong class="pp-detail-asset"></strong><small class="pp-detail-serial"></small></div>
        <div class="pp-detail-field"><span>Ημερομηνία κύκλου</span><strong class="pp-detail-cycle"></strong></div>
        <div class="pp-detail-field"><span>Συχνότητα</span><strong class="pp-detail-interval"></strong></div>
      </div>
      <div class="pp-detail-progress">
        <p class="preventive-pack-detail-status" role="status">Φόρτωση επίσκεψης…</p>
        <progress class="pp-detail-meter" max="1" value="0" aria-label="Ολοκλήρωση εργασιών" hidden></progress>
      </div>
      <div class="preventive-pack-detail-table" hidden>
        <div class="pp-detail-section-heading"><h4>Εργασίες συντήρησης</h4><span class="pp-detail-task-count"></span></div>
        <table class="library-table">
          <thead><tr>
            <th scope="col">Εργασία / Θέση</th><th scope="col">Πρόγραμμα</th>
            <th scope="col">Κατάσταση</th><th scope="col">Ενέργεια</th>
          </tr></thead><tbody></tbody>
        </table>
      </div>
    </div>
    <form method="dialog" class="pp-detail-footer">
      <button type="button" class="btn-secondary pp-detail-print" disabled>🖨 Print</button>
      <button type="submit" class="btn-secondary">Κλείσιμο</button>
    </form>
  `;

  const printButton = dialog.querySelector(".pp-detail-print");
  printButton.addEventListener("click", async () => {
    if (dialog.dataset.uploading === "true") return;
    printButton.disabled = true;
    try { await printPreventivePackageVisit(visitId); }
    finally { if (dialog.isConnected) printButton.disabled = dialog.dataset.uploading === "true"; }
  });
  const heading = dialog.querySelector("h3");
  const status = dialog.querySelector("[role=status]");
  dialog.querySelector(".pp-detail-code").textContent = code;
  dialog.querySelector(".pp-detail-close").addEventListener("click", () => {
    if (dialog.dataset.uploading !== "true") dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.appendChild(dialog);
  dialog.addEventListener("cancel", event => {
    if (dialog.dataset.uploading === "true") event.preventDefault();
  });
  dialog.querySelector('form[method="dialog"]').addEventListener("submit", event => {
    if (dialog.dataset.uploading === "true") event.preventDefault();
  });
  dialog.showModal();

  try {
    const response = await fetch("/preventive-package-visits/" + encodeURIComponent(visitId), {
      cache: "no-store"
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const { visit } = await response.json();
    if (!dialog.isConnected || !dialog.open) return;

    heading.textContent = visit.title;
    dialog.querySelector(".pp-detail-asset").textContent = visit.asset_model || "—";
    dialog.querySelector(".pp-detail-serial").textContent = visit.serial_number ? "SN " + visit.serial_number : "";
    dialog.querySelector(".pp-detail-cycle").textContent =
      (visit.cycle_due_date || "").split("-").reverse().join("/") || "—";
    dialog.querySelector(".pp-detail-interval").textContent =
      "Κάθε " + visit.interval_months + (visit.interval_months === 1 ? " μήνα" : " μήνες");
    dialog.querySelector(".pp-detail-fields").hidden = false;
    const lifecycle = dialog.querySelector(".pp-detail-lifecycle");
    lifecycle.textContent = visit.closed_at ? "Κλειστή επίσκεψη" : "Ενεργή επίσκεψη";
    lifecycle.classList.toggle("is-closed", Boolean(visit.closed_at));

    const time = new Intl.DateTimeFormat("el-GR", {
      timeZone: "Europe/Athens", day: "2-digit", month: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    });
    const format = value => {
      const date = new Date(value);
      return value && Number.isFinite(date.getTime()) ? time.format(date) : "—";
    };
    const rows = dialog.querySelector("tbody");

    for (const task of visit.tasks) {
      const row = rows.insertRow();
      const taskCell = row.insertCell();
      const taskLink = document.createElement("button");
      taskLink.type = "button";
      taskLink.className = "btn-secondary pp-detail-task-link";
      taskLink.textContent = task.task;
      taskLink.addEventListener("click", () => {
        if (dialog.dataset.uploading === "true") return;
        dialog.close();
        viewTask(task.id);
      });
      taskCell.appendChild(taskLink);
      const location = [task.section, task.unit].filter(Boolean).join(" / ");
      if (location) {
        const meta = document.createElement("small");
        meta.textContent = location;
        taskCell.append(document.createElement("br"), meta);
      }
      const schedule = row.insertCell();
      schedule.className = "pp-detail-schedule";
      schedule.textContent = format(task.planned_start_at) + " → " + format(task.due_date);
      const statusCell = row.insertCell();
      const pill = document.createElement("span");
      pill.className = "pp-detail-task-status";
      pill.classList.toggle("is-done", task.status === "Done");
      pill.classList.toggle("is-overdue", task.status === "Overdue");
      pill.classList.toggle("is-planned", task.status === "Planned");
      pill.textContent = task.status === "Done" ? "✓ Done" : task.status || "—";
      statusCell.appendChild(pill);
      const actionCell = row.insertCell();
      if (!visit.closed_at && task.status === "Done" && task.execution_id &&
          task.prev_due_date && hasRole("admin", "planner")) {
        const undo = document.createElement("button");
        undo.type = "button";
        undo.className = "btn-secondary preventive-visit-undo";
        undo.textContent = "↶ Undo";
        undo.title = "Επαναφορά στην προηγούμενη προθεσμία";
        undo.addEventListener("click", () => undoActivePreventiveVisitTask(dialog, String(visit.id), code, task));
        actionCell.appendChild(undo);
      }
    }

    const done = visit.tasks.filter(task => task.status === "Done").length;
    status.textContent = done + "/" + visit.tasks.length + " ολοκληρωμένες εργασίες";
    dialog.querySelector(".preventive-pack-detail-table").hidden = !visit.tasks.length;
    const meter = dialog.querySelector(".pp-detail-meter");
    meter.max = Math.max(visit.tasks.length, 1);
    meter.value = done;
    if (visit.tasks.length) {
      // Only show 100% when every task is complete.
      meter.parentElement.dataset.completion = Math.floor(done * 100 / visit.tasks.length) + "%";
    }
    meter.hidden = false;
    dialog.querySelector(".pp-detail-task-count").textContent = visit.tasks.length + " εργασίες";
    const pending=visit.tasks.filter(t=>t.status==="Planned"&&!t.execution_id);
    if(!visit.closed_at&&pending.length&&hasRole("admin","planner","technician")){
      const bulk=document.createElement("button");
      bulk.type="button";bulk.className="btn-secondary";bulk.textContent="✓ Bulk Done";
      bulk.onclick=async()=>{
        if(dialog.dataset.uploading==="true")return;
        if(!state.techniciansData?.length)await loadTechnicians();
        const people=state.techniciansData.filter(t=>t.active!==false);
        window.openPackageBulk({parent:dialog,title:code+" · "+visit.title,production:true,people,
          steps:pending.map(t=>({index:Number(t.id),title:t.task,minutes:t.duration_min,
            detail:[t.impact!=="normal"&&t.impact,t.section,t.unit].filter(Boolean).join(" · ")})),
          async save({steps,person,executedAt}){
            const response=await fetch(API+"/tasks/bulk-done",{method:"POST",
              headers:{"Content-Type":"application/json"},
              body:JSON.stringify({ppVisit:visit.id,taskIds:steps.map(s=>s.index),durations:steps.map(s=>s.actual),
                technician_id:person,completed_by:people.find(t=>Number(t.id)===person).name,completed_at:executedAt})});
            if(!response.ok||!(await response.json()).success)throw Error("Bulk failed");
          },
          async after(){
            dialog.close();
            await Promise.allSettled([loadTasks(),loadHistory(),loadCompletedKpi()]);
            if(state.currentAssetSerial&&typeof buildAssetViewData==="function"){
              buildAssetViewData(state.currentAssetSerial);
              if(document.getElementById("assetViewOverlay")?.style.display==="flex")renderAssetTasksTable(state.assetActiveTasks);
            }
            if(!document.querySelector("dialog.preventive-pack-detail[open]")&&hasRole("admin","planner","technician"))
              openPreventivePackDetail(visit.id,code);
          }
        });
      };
      dialog.querySelector(".pp-detail-footer").prepend(bulk);
    }
    if (visit.closed_at) lifecycle.title = "Κλείσιμο: " + format(visit.closed_at);
    if(visit.closed_at&&hasRole('admin','planner')){
      const undoVisit=document.createElement('button');undoVisit.type='button';undoVisit.className='btn-secondary pp-closed-undo-open';undoVisit.textContent='↶ Undo Visit';undoVisit.onclick=()=>showClosedPreventiveVisitUndo(dialog,String(visit.id),code);dialog.querySelector('.pp-detail-footer').prepend(undoVisit);
    }
    printButton.disabled = false;
    void addPreventiveVisitDocuments(dialog, String(visit.id));
  } catch (error) {
    console.error("Could not load Preventive Pack detail:", error);
    status.textContent = "Δεν ήταν δυνατή η φόρτωση της επίσκεψης.";
  }
}

function appendPreventivePackTaskRows(tbody, tasks) {
  const first = tasks[0];
  const row = document.createElement("tr");
  row.classList.add("task-preventive");
  row.insertCell().textContent =
    [first.machine_name || first.asset_name, first.serial_number && "SN " + first.serial_number]
      .filter(Boolean).join(" · ");
  row.insertCell();
  row.insertCell();

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "btn-secondary";
  const ready = first.packReadyToClose;
  const taskCount = ready ? first.preventive_package_task_count : tasks.length;
  toggle.textContent = (first.preventive_package_title || "Preventive Pack") +
    " · " + taskCount + (taskCount === 1 ? " εργασία" : " εργασίες");
  toggle.setAttribute("aria-expanded", "false");
  const taskCell = row.insertCell();
  const heading = document.createElement("div");
  heading.className = "task-pack-row-heading";
  toggle.classList.add("task-pack-row-toggle");
  toggle.title = toggle.textContent;
  const title = document.createElement("span");
  title.className = "task-row-title-clamp";
  title.textContent = toggle.textContent;
  toggle.replaceChildren(title);
  if (first.preventive_package_id) {
    const code = "PP" + String(first.preventive_package_id).padStart(4, "0");
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "preventive-pack-badge";
    badge.textContent = code;
    badge.title = "Άνοιγμα Preventive Pack";
    badge.addEventListener("click", () => openPreventivePackDetail(first.preventive_package_visit_id, code));
    heading.appendChild(badge);
  }
  if (ready) title.title = title.textContent;
  heading.appendChild(ready ? title : toggle);
  taskCell.appendChild(heading);
  if (first.preventive_package_task_count != null && first.preventive_package_done_count != null) {
    const progress = document.createElement("small");
    progress.className = "preventive-visit-progress";
    progress.textContent = first.preventive_package_done_count + "/" +
      first.preventive_package_task_count + " ολοκληρωμένες";
    taskCell.appendChild(progress);
  }

  const interval = first.preventive_package_interval_months;
  row.insertCell().textContent = interval
    ? "Preventive Pack · " + interval + (interval === 1 ? " μήνας" : " μήνες")
    : "Preventive Pack";
  row.insertCell().textContent =
    (first.preventive_package_cycle_due_date || "").split("-").reverse().join("/") || "—";
  row.insertCell().innerHTML = ready
    ? '<span class="status-pill status-done">Έτοιμο για κλείσιμο</span>'
    : statusPill(first);
  row.insertCell();

  tbody.appendChild(row);
  if (ready) return;

  const timeFormat = new Intl.DateTimeFormat("el-GR", {
    timeZone: "Europe/Athens", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const children = [...tasks]
    .sort((a, b) => a.preventive_package_task_order - b.preventive_package_task_order)
    .map(task => {
      const child = buildRow(task);
      child.classList.remove("task-planned-manual");
      child.classList.add("task-preventive");
      child.style.display = "none";
      child.cells[4].textContent = "Preventive Pack";

      const start = new Date(task.planned_start_at);
      const end = new Date(task.due_date);
      if (task.planned_start_at && task.due_date &&
          Number.isFinite(start.getTime()) && Number.isFinite(end.getTime())) {
        const schedule = document.createElement("small");
        schedule.textContent = timeFormat.format(start) + "–" + timeFormat.format(end);
        child.cells[5].append(document.createElement("br"), schedule);
      }

      tbody.appendChild(child);
      return child;
    });

  toggle.addEventListener("click", () => {
    const expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!expanded));
    for (const child of children) {
      child.style.display = expanded ? "none" : "";
    }
  });
}

function renderTable() {
  // Only a mounted default Unified Tasks view can take over this render.
  const tab = document.getElementById("tab-tasks");
  if (tab?.classList.contains("ux-unified") &&
      !tab.dispatchEvent(new Event("cmms:tasks-render", { cancelable: true }))) return;

  const tbody = document.querySelector("#tasksTable tbody");
  if (!tbody) return;

  tbody.innerHTML = "";

  const q = document.getElementById("taskSearch")?.value || "";

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const weekEnd = new Date(today);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const source = filterByTaskType([...state.tasksData, ...preventivePacksReadyToClose]);
console.log("renderTable(): tasksData =", state.tasksData.length, "source(after type) =", source.length, "type =", state.activeTaskTypeFilter);

const filtered = source


  // 🔍 SEARCH
  .filter(t => matchesSearch(t, q) ||
    (t.preventive_package_title || "").toLowerCase().includes(q.toLowerCase()))

  // 🟨🔵 TASK TYPE FILTER (MASTER)
.filter(t => {

  const plannedOn =
    document.querySelector('[data-type="planned"]')?.classList.contains("active");

  const preventiveOn =
    document.querySelector('[data-type="preventive"]')?.classList.contains("active");

  // 🔵 και τα 2 ON → όλα
  if (plannedOn && preventiveOn) {
    return true;
  }

  // 🟢 μόνο preventive
  if (preventiveOn) {
    return Boolean(t.preventive_package_visit_id) || isPreventive(t);
  }

  // 🟡 μόνο planned
  if (plannedOn) {
    return !t.preventive_package_visit_id && isPlannedManual(t);
  }

  // ⚠ safety (αν κατά λάθος είναι και τα 2 OFF → δείξε όλα)
  return true;
})


    // ASSET FILTER
    .filter(t => {
      if (state.activeAssetFilter === "all") return true;

      return (
        String(t.asset_id) ===
        String(state.activeAssetFilter)
      );
    })

    // =====================
    // DATE FILTER (UNIFIED – FIXED)
    // =====================
    .filter(t => {
      const hasDue = !!t.due_date;

      // 🔴 Custom date range (priority)
      if (state.taskDateFrom || state.taskDateTo) {
        if (!hasDue) return false;

        const due = new Date(t.due_date);
        due.setHours(0, 0, 0, 0);

        if (state.taskDateFrom && due < state.taskDateFrom) return false;
        if (state.taskDateTo && due > state.taskDateTo) return false;
        return true;
      }

      // 🟢 Quick date filters
      if (state.activeDateFilter === "today") {
        if (!hasDue) return false;
        const due = new Date(t.due_date);
        due.setHours(0, 0, 0, 0);
        return due.getTime() === today.getTime();
      }

      if (state.activeDateFilter === "week") {
        if (!hasDue) return false;
        const due = new Date(t.due_date);
        due.setHours(0, 0, 0, 0);
        return due >= today && due <= weekEnd;
      }

      if (state.activeDateFilter === "overdue") {
        if (!hasDue) return false;
        const due = new Date(t.due_date);
        due.setHours(0, 0, 0, 0);
        return due < today;
      }

      // ⚪ ALL → ΔΕΝ φιλτράρουμε τίποτα
      return true;
    })

    // =====================
    // SORT (STABLE & CORRECT)
    // =====================
    .sort((a, b) => {
      const order = {
        overdue: 0,
        today: 1,
        soon: 2,
        ok: 3,
        unknown: 4,
        done: 5
      };

      const da = order[getDueState(a)] ?? 99;
      const db = order[getDueState(b)] ?? 99;

      if (da !== db) return da - db;

      // secondary sort by due_date
      if (!a.due_date && b.due_date) return 1;
      if (!b.due_date && a.due_date) return -1;
      if (!a.due_date && !b.due_date) return 0;

      return new Date(a.due_date) - new Date(b.due_date);
    });

  // =====================
  // UPDATE TASKS COUNT + DURATION
  // =====================
  const countEl = document.getElementById("tasksCountLabel");
  if (countEl) {
    const activeTasks = filtered.filter(task => !task.packReadyToClose);
    const n = activeTasks.length;
    const readyCount = filtered.length - n;

    const totalMinutes = activeTasks.reduce((sum, t) => {
      return t.duration_min != null ? sum + Number(t.duration_min) : sum;
    }, 0);

    let label = `${n} task${n === 1 ? "" : "s"}`;

    if (totalMinutes > 0) {
      label += ` • ${formatDuration(totalMinutes)}`;
    }

    if (readyCount) label += " • " + readyCount + " προς κλείσιμο";
    countEl.textContent = label;
    countEl.classList.toggle("zero", n === 0 && readyCount === 0);
  }

  // =====================
  // PAGINATION
  // =====================

  const displayRows = [];
  const preventivePacks = new Map();
  for (const task of filtered) {
    const visitId = task.preventive_package_visit_id;
    if (!visitId) {
      displayRows.push({ task });
      continue;
    }

    let tasks = preventivePacks.get(visitId);
    if (!tasks) {
      tasks = [];
      preventivePacks.set(visitId, tasks);
      displayRows.push({ tasks });
    }
    tasks.push(task);
  }

  const totalRows = displayRows.length;
  const pageSize = getTasksPageSize();

  const totalPages = Math.max(
    1,
    Math.ceil(totalRows / pageSize)
  );

    // Safety: if filters reduce the number of pages
    if (tasksCurrentPage > totalPages) {
      tasksCurrentPage = totalPages;
    }

    if (tasksCurrentPage < 1) {
      tasksCurrentPage = 1;
    }

  const startIndex =
    (tasksCurrentPage - 1) * pageSize;

  const endIndex =
    Math.min(
      startIndex + pageSize,
      totalRows
  );

  for (const row of displayRows.slice(startIndex, endIndex)) {
    if (row.tasks) {
      appendPreventivePackTaskRows(tbody, row.tasks);
    } else {
      tbody.appendChild(buildRow(row.task));
    }
  }

  // =====================
  // PAGINATION UI
  // =====================

  const infoEl =
    document.getElementById("tasksPaginationInfo");

  const pageLabel =
    document.getElementById("tasksPageLabel");

  const prevBtn =
    document.getElementById("tasksPrevPage");

  const nextBtn =
    document.getElementById("tasksNextPage");

  if (infoEl) {
    infoEl.textContent =
      totalRows === 0
        ? "Showing 0–0 of 0"
        : `Showing ${startIndex + 1}–${endIndex} of ${totalRows}`;
  }

  if (pageLabel) {
    pageLabel.textContent =
      `${tasksCurrentPage} / ${totalPages}`;
  }

  if (prevBtn) {
    prevBtn.disabled =
      tasksCurrentPage <= 1;
  }

  if (nextBtn) {
    nextBtn.disabled =
      tasksCurrentPage >= totalPages;
  }
}

// =====================
// PRINT TASK (FRONTEND)
// =====================
function printTask(taskId) {
  if (!taskId) return;
  window.open(`${API}/api/tasks/${taskId}/print`, "_blank");
}

function printTasks() {
  const tasks = getFilteredTasksForPrint();
  console.log("PRINT DEBUG:", {
  activeAssetFilter: state.activeAssetFilter,
  tasksLength: state.tasksData.length,
  filtered: getFilteredTasksForPrint()
});

  if (!Array.isArray(tasks) || tasks.length === 0) {
    alert("No tasks to print");
    return;
  }

  const totalMinutes = tasks.reduce(
    (sum, t) => t.duration_min != null ? sum + Number(t.duration_min) : sum,
    0
  );

  window.printTaskSchedule({
    tasks,
    meta: {
      date: new Date().toLocaleDateString("el-GR"),
      period: getCurrentPeriodLabel(),
      asset: getAssetFilterLabel(),
      status: getStatusFilterLabel(),
      totalDuration: totalMinutes > 0 ? formatDuration(totalMinutes) : ""
    },
    helpers: {
      formatDate,
      formatDuration,
      getDueState
    }
  });
}

/* ===================================
   TECHNICIANS DROPDOWN (BREAKDOWN TASK)
 ===================================== */
  function populateBreakdownTechnicians() {
  const sel = document.getElementById("nt-technician");
  if (!sel || !Array.isArray(state.techniciansData)) return;

  sel.innerHTML = `<option value="">Select Technician</option>`;

  state.techniciansData
    .filter(t => t.active !== false)
    .sort((a, b) => a.name.localeCompare(b.name, "el"))
    .forEach(t => {
      const opt = document.createElement("option");
      opt.value = t.id;         // 👈 FK
      opt.textContent = t.name; // 👈 visible
      sel.appendChild(opt);
    });
}

/* =====================
   FILTER EVENTS
===================== */

getEl("machineFilter")?.addEventListener("change", () => {
  renderTable();
});
document
  .getElementById("taskSearch")
  ?.addEventListener("input", (e) => {
    console.log("SEARCH INPUT:", e.target.value);
    renderTable();
  });

  document
  .getElementById(
    "nt-record-completed"
  )
  ?.addEventListener(
    "change",
    applyCompletedPlannedUI
  );

/* =====================
   ADD TASK TYPE LOGIC
   Planned vs Unplanned (SAFE TOGGLE)
===================== */

function applyAddTaskTypeUI(isPlanned) {

  // 🔹 Title
  const title = document.getElementById("addTaskTitle");
  if (title) {
    title.textContent = isPlanned
      ? "New Planned Task"
      : "New Unplanned Task (Breakdown)";
  }

  // 🔹 HARD RESET (hide everything first)
  document.querySelectorAll(".planned-only, .unplanned-only")
    .forEach(el => el.style.display = "none");

  // 🔹 Show correct mode
  if (isPlanned) {
    document.querySelectorAll(".planned-only")
      .forEach(el => el.style.display = "block");

      applyCompletedPlannedUI();
  } else {
    document.querySelectorAll(".unplanned-only")
      .forEach(el => el.style.display = "block");
      // 🔥 NEW — Populate technicians when breakdown mode
      populateBreakdownTechnicians();
  }

  // 🔹 Visual cue on modal
  const modal = document.getElementById("addTaskModal");
  if (modal) {
    modal.classList.toggle("unplanned-mode", !isPlanned);
  }
}

/* =========================================================
   COMPLETED PLANNED TASK UI

   Normal Planned:
   - Due Date visible
   - Estimated Duration visible

   Record as Completed:
   - Planned scheduling hidden
   - Technician visible
   - Actual Completion visible
   - Actual Service Time visible

   Existing Unplanned / Breakdown UI is untouched.
========================================================= */

function applyCompletedPlannedUI() {

  const checkbox =
    document.getElementById(
      "nt-record-completed"
    );


  const completedBlock =
    document.getElementById(
      "completedPlannedExecutionBlock"
    );


  const dueInput =
    document.getElementById(
      "nt-due"
    );


  const plannedSchedulingBlock =
    dueInput?.closest(
      ".addtask-block"
    );


  if (
    !checkbox ||
    !completedBlock ||
    !plannedSchedulingBlock
  ) {
    return;
  }


  const completed =
    checkbox.checked === true;


  plannedSchedulingBlock.style.display =
    completed
      ? "none"
      : "";


  completedBlock.style.display =
    completed
      ? "grid"
      : "none";


  /* =====================
     RESET INACTIVE MODE
  ===================== */

  if (completed) {
    populateCompletedPlannedTechnicians();
    setCompletedPlannedMaxDate();
  }
  // Switching modes must not discard the user's schedule, duration or completion draft.
  initNewTaskPrefill();

}

/* =========================================================
   POPULATE COMPLETED PLANNED TECHNICIANS
========================================================= */

async function populateCompletedPlannedTechnicians() {

  const select =
    document.getElementById(
      "nt-completed-technician"
    );


  if (!select) {
    return;
  }


  const previousTechnician=select.value;
  select.replaceChildren(
    new Option(
      "Select Technician",
      ""
    )
  );


  try {

    const res =
      await fetch(
        `${API}/technicians`
      );


    if (!res.ok) {

      throw new Error(
        "Failed to load technicians"
      );

    }


    const technicians =
      await res.json();


    if (
      !Array.isArray(technicians)
    ) {
      return;
    }


    technicians
      .filter(t =>
        t &&
        t.id != null
      )
      .forEach(t => {

        select.add(
          new Option(
            t.name || `Technician ${t.id}`,
            t.id
          )
        );

      });


    if(!select.value&&[...select.options].some(option=>option.value===previousTechnician))select.value=previousTechnician;
  } catch (err) {

    console.error(
      "POPULATE COMPLETED PLANNED TECHNICIANS ERROR:",
      err
    );

  }

}

// 🔁 Change handler
document.getElementById("taskPlannedType")
  ?.addEventListener("change", e => {
    applyAddTaskTypeUI(e.target.value === "planned");
  });

// =====================
// TASKS PAGINATION EVENTS
// =====================

document
  .getElementById("tasksPrevPage")
  ?.addEventListener("click", () => {
    if (tasksCurrentPage <= 1) return;

    tasksCurrentPage--;
    renderTable();
  });

document
  .getElementById("tasksNextPage")
  ?.addEventListener("click", () => {
    tasksCurrentPage++;
    renderTable();
  });

// =====================
// TASKS AUTO PAGE SIZE
// =====================

let tasksResizeTimer = null;

window.addEventListener("resize", () => {
  clearTimeout(tasksResizeTimer);

  tasksResizeTimer = setTimeout(() => {
    tasksCurrentPage = 1;
    renderTable();
  }, 150);
});

/* =========================================================
   TASK VIEW — LOAD ATTACHMENTS
========================================================= */

async function loadTaskAttachments(taskId) {

  const section =
    document.getElementById(
      "taskAttachmentsSection"
    );


  const list =
    document.getElementById(
      "taskAttachmentsList"
    );


  const usage =
    document.getElementById(
      "taskAttachmentsUsage"
    );


  if (
    !section ||
    !list ||
    !usage
  ) {
    return;
  }


  /* =====================
     RESET
  ===================== */

  section.style.display =
    "none";

  list.innerHTML = "";

  /* Reset generic attachment usage counters */
  list.dataset.genericAttachmentCount =
    "0";

  list.dataset.genericAttachmentBytes =
    "0";

  usage.textContent =
    "";

  try {

    const response =
      await fetch(
        `${API}/attachments/TASK/${taskId}`
      );


    const data =
      await response
        .json()
        .catch(() => ({}));


    if (!response.ok) {

      throw new Error(
        data?.error ||
        "Failed to load attachments"
      );

    }


    const attachments =
      Array.isArray(
        data.attachments
      )
        ? data.attachments
        : [];


    /* =====================================================
      NO GENERIC ATTACHMENTS

      Keep the section hidden for now.
      The Preventive loader may show it immediately after.
    ===================================================== */

    if (
      attachments.length === 0
    ) {

      list.dataset.genericAttachmentCount =
        "0";

      list.dataset.genericAttachmentBytes =
        "0";

      return;

    }

    /* =====================
       USAGE
    ===================== */

    const totalBytes =
      Number(
        data.usage
          ?.totalBytes || 0
      );

    /* =====================================================
      STORE GENERIC ATTACHMENT USAGE

      Used later when Preventive shared attachments
      are appended to the same TaskView section.
    ===================================================== */

    list.dataset.genericAttachmentCount =
      String(
        attachments.length
      );


    list.dataset.genericAttachmentBytes =
      String(
        totalBytes
      );

    usage.textContent =
      `${attachments.length} file${
        attachments.length === 1
          ? ""
          : "s"
      } · ${formatAttachmentSize(
        totalBytes
      )}`;


    /* =====================
       RENDER ATTACHMENTS
    ===================== */

   attachments.forEach(
  async attachment => {

    const item =
      document.createElement(
        "div"
      );


    item.className =
      "task-attachment-view-item";


    /* =====================
       PREVIEW
    ===================== */

    const preview =
      document.createElement(
        "div"
      );


    preview.className =
      "task-attachment-preview";


    if (
      String(
        attachment.mime_type || ""
      ).startsWith(
        "image/"
      )
    ) {

      try {

        const previewRes =
          await fetch(
            `${API}/attachments/${attachment.id}/open`
          );


        const previewData =
          await previewRes
            .json()
            .catch(
              () => ({})
            );


        if (
          previewRes.ok &&
          previewData?.url
        ) {

          const img =
            document.createElement(
              "img"
            );


          img.src =
            previewData.url;


          img.alt =
            attachment.file_name ||
            "Attachment";


          img.className =
            "task-attachment-thumbnail";


          img.addEventListener(
            "click",
            () => {

              openTaskAttachment(
                attachment.id
              );

            }
          );


          preview.appendChild(
            img
          );

        }

      } catch (err) {

        console.error(
          "ATTACHMENT PREVIEW ERROR:",
          err
        );

      }

    } else if (
      attachment.mime_type ===
      "application/pdf"
    ) {

      const pdfBadge =
        document.createElement(
          "div"
        );


      pdfBadge.className =
        "task-attachment-pdf-badge";


      pdfBadge.textContent =
        "PDF";


      preview.appendChild(
        pdfBadge
      );

    }


    /* =====================
       MAIN INFO
    ===================== */

    const main =
      document.createElement(
        "div"
      );


    main.className =
      "task-attachment-view-main";


    const name =
      document.createElement(
        "div"
      );


    name.className =
      "task-attachment-view-name";


    name.textContent =
      attachment.file_name ||
      "Attachment";


    const meta =
      document.createElement(
        "div"
      );


    meta.className =
      "task-attachment-view-meta";


    const metaParts =
      [];


    metaParts.push(
      formatAttachmentSize(
        attachment.file_size
      )
    );


    if (
      attachment.uploaded_by
    ) {

      metaParts.push(
        `Uploaded by ${attachment.uploaded_by}`
      );

    }


    if (
      attachment.uploaded_at
    ) {

      metaParts.push(
        new Date(
          attachment.uploaded_at
        ).toLocaleString(
          "el-GR",
          {
            day:
              "2-digit",

            month:
              "2-digit",

            year:
              "numeric",

            hour:
              "2-digit",

            minute:
              "2-digit",

            hour12:
              false
          }
        )
      );

    }


    meta.textContent =
      metaParts.join(
        " · "
      );


    main.appendChild(
      name
    );


    main.appendChild(
      meta
    );


    /* =====================
       OPEN BUTTON
    ===================== */

    const openBtn =
      document.createElement(
        "button"
      );


    openBtn.type =
      "button";


    openBtn.className =
      "task-attachment-open-btn";


    openBtn.textContent =
      attachment.mime_type ===
      "application/pdf"
        ? "Open PDF"
        : "Open";


    openBtn.addEventListener(
      "click",
      () => {

        openTaskAttachment(
          attachment.id
        );

      }
    );


    /* =====================
       BUILD ITEM
    ===================== */

    item.appendChild(
      preview
    );


    item.appendChild(
      main
    );


    item.appendChild(
      openBtn
    );


    list.appendChild(
      item
    );

  }
);


    /* =====================
       SHOW SECTION
    ===================== */

    section.style.display =
      "block";


  } catch (err) {

    console.error(
      "LOAD TASK ATTACHMENTS ERROR:",
      err
    );


    section.style.display =
      "none";

  }

}


/* =========================================================
   TASK VIEW — OPEN ATTACHMENT

   Backend returns a temporary signed
   URL for the private R2 object.
========================================================= */

async function openTaskAttachment(
  attachmentId
) {

  try {

    const response =
      await fetch(
        `${API}/attachments/${attachmentId}/open`
      );


    const data =
      await response
        .json()
        .catch(() => ({}));


    if (!response.ok) {

      throw new Error(
        data?.error ||
        "Failed to open attachment"
      );

    }


    if (!data?.url) {

      throw new Error(
        "Attachment URL not available"
      );

    }


    window.open(
      data.url,
      "_blank",
      "noopener,noreferrer"
    );


  } catch (err) {

    console.error(
      "OPEN TASK ATTACHMENT ERROR:",
      err
    );


    alert(
      err.message
    );

  }

}

const expandedAssetPreventiveVisits = new Set();

function groupAssetPreventiveVisits(tbody, tasks) {
  const groups = new Map();
  for (const task of tasks) {
    const id = task.preventive_package_visit_id;
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(task);
  }
  for (const [visitId, group] of groups) {
    const children = [...tbody.children].filter(row => row.dataset.preventiveVisitId === String(visitId));
    if (!children.length) continue;
    const first = group[0];
    const header = document.createElement("tr");
    header.className = "task-preventive";
    const cell = header.insertCell();
    cell.colSpan = 7;
    const actions = document.createElement("div");
    actions.className = "preventive-visit-actions";
    const code = "PP" + String(first.preventive_package_id || "").padStart(4, "0");
    const view = document.createElement("button");
    view.type = "button";
    view.className = "preventive-pack-badge";
    view.textContent = code + " · View";
    view.addEventListener("click", () => openPreventivePackDetail(visitId, code));
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "btn-secondary";
    const total = first.preventive_package_task_count;
    const done = first.preventive_package_done_count;
    toggle.textContent = (first.preventive_package_title || "Preventive Pack") +
      (total != null && done != null ? " · " + done + "/" + total + " completed" : "");
    const due = document.createElement("span");
    due.textContent = "Due " + (first.preventive_package_cycle_due_date || "—");
    actions.append(view, toggle, due);
    cell.appendChild(actions);
    tbody.insertBefore(header, children[0]);
    // Preserve the task order after moving rows under their package.
    children.sort((a, b) => Number(a.dataset.preventiveTaskOrder || 0) - Number(b.dataset.preventiveTaskOrder || 0));
    let previous = header;
    for (const child of children) {
      previous.after(child);
      previous = child;
    }
    const applyExpansion = () => {
      const expanded = expandedAssetPreventiveVisits.has(String(visitId));
      toggle.setAttribute("aria-expanded", String(expanded));
      for (const child of children) child.hidden = !expanded;
    };
    toggle.addEventListener("click", () => {
      const key = String(visitId);
      if (expandedAssetPreventiveVisits.has(key)) expandedAssetPreventiveVisits.delete(key);
      else expandedAssetPreventiveVisits.add(key);
      applyExpansion();
    });
    applyExpansion();
  }
}

async function addPreventiveVisitDocuments(dialog, visitId) {
  const section = document.createElement("section");
  section.className = "preventive-visit-documents";
  const heading = document.createElement("h4");
  heading.textContent = "Συνημμένα συντήρησης";
  const usage = document.createElement("p");
  usage.setAttribute("role", "status");
  usage.textContent = "Φόρτωση συνημμένων…";
  const list = document.createElement("div");
  list.className = "preventive-visit-files";
  const form = document.createElement("form");
  const label = document.createElement("label");
  label.textContent = "Προσθήκη συνημμένων συντήρησης";
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = "application/pdf,image/jpeg,image/png,image/webp";
  label.appendChild(input);
  const limits = document.createElement("small");
  limits.textContent = "Έως 5 αρχεία ανά επέμβαση, 8 MB συνολικά · PDF, JPG, PNG, WebP";
  const save = document.createElement("button");
  save.type = "submit";
  save.className = "btn-secondary";
  save.textContent = "Upload";
  const error = document.createElement("p");
  error.className = "preventive-visit-error";
  error.setAttribute("role", "alert");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn-secondary";
  retry.textContent = "Επαναφόρτωση συνημμένων";
  retry.hidden = true;
  form.append(label, limits, save);
  section.append(heading, usage, list, form, retry, error);
  dialog.querySelector(".pp-detail-body").appendChild(section);
  let uploading = false;
  let currentUsage = null;
  const endpoint = "/attachments/PREVENTIVE_VISIT/" + encodeURIComponent(visitId);
  const closeButton = dialog.querySelector('form[method="dialog"] button[type="submit"]');
  const printButton = dialog.querySelector(".pp-detail-print");
  const stopClose = event => { if (uploading) event.preventDefault(); };
  dialog.addEventListener("cancel", stopClose);
  dialog.querySelector('form[method="dialog"]').addEventListener("submit", stopClose);

  async function reload() {
    save.disabled = true;
    currentUsage = null;
    retry.hidden = true;
    error.textContent = "";
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error("Δεν φορτώθηκαν τα συνημμένα. Ελέγξτε τη σύνδεση και δοκιμάστε ξανά.");
      const data = await response.json();
      if (!Array.isArray(data.attachments)) throw new Error("Μη έγκυρη λίστα συνημμένων.");
      if (!dialog.isConnected) return;
      currentUsage = data.usage;
      usage.textContent = data.attachments.length + "/5 αρχεία · " +
        formatAttachmentSize(Number(data.usage?.totalBytes || 0)) + " / 8 MB";
      list.replaceChildren();
      const photos = data.attachments.filter(file => file.mime_type?.startsWith("image/"));
      for (const file of data.attachments) {
        const isPhoto = file.mime_type?.startsWith("image/");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "preventive-visit-file preventive-visit-preview";
        button.setAttribute("aria-label", "Άνοιγμα " + file.file_name);
        button.title = file.file_name;

        const preview = document.createElement("span");
        preview.className = "pp-file-preview-area";
        const fallback = document.createElement("span");
        fallback.className = "pp-file-preview-label";
        fallback.textContent = isPhoto ? "Φωτογραφία" : "PDF";
        preview.appendChild(fallback);

        if (isPhoto) {
          const image = document.createElement("img");
          image.alt = "";
          image.hidden = true;

          preview.appendChild(image);
          image.addEventListener("load", () => {
            if (!image.isConnected) return;
            image.hidden = false;
            fallback.hidden = true;
          }, { once: true });
          image.addEventListener("error", () => {
            image.hidden = true;
            fallback.hidden = false;
          });
          void incidentPhotoUrl(file.id).then(url => {
            if (dialog.isConnected && list.contains(button)) image.src = url;
          }).catch(failure => console.error("Could not load package thumbnail:", failure));
        }

        const name = document.createElement("span");
        name.className = "pp-file-preview-name";
        name.textContent = file.file_name;
        const size = document.createElement("span");
        size.className = "pp-file-preview-size";
        size.textContent = formatAttachmentSize(Number(file.file_size || 0));
        button.append(preview, name, size);
        button.addEventListener("click", () => {
          if (isPhoto) openIncidentPhotoViewer(photos, photos.indexOf(file));
          else openTaskAttachment(file.id);
        });
        list.appendChild(button);
      }
      save.disabled = false;
    } catch (failure) {
      error.textContent = failure.message;
      retry.hidden = false;
    }
  }
  retry.addEventListener("click", reload);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (uploading || !currentUsage || save.disabled) return;
    const files = [...input.files];
    if (!files.length) { error.textContent = "Επιλέξτε αρχεία."; return; }
    if (files.some(file => !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      error.textContent = "Επιτρέπονται PDF, JPG, PNG και WebP."; return;
    }
    if (Number(currentUsage.fileCount || 0) + files.length > 5 ||
        Number(currentUsage.totalBytes || 0) + files.reduce((sum, file) => sum + file.size, 0) > 8 * 1024 * 1024) {
      error.textContent = "Το σύνολο ανά επέμβαση πρέπει να είναι έως 5 αρχεία και 8 MB."; return;
    }
    uploading = true;
    dialog.dataset.uploading = "true";
    input.disabled = save.disabled = closeButton.disabled = true;
    if (printButton) printButton.disabled = true;
    save.textContent = "Uploading…";
    error.textContent = "";
    try {
      await uploadCmmsAttachments(endpoint, files, localStorage.getItem(TECHNICIAN_ID_STORAGE_KEY));
      input.value = "";
      await reload();
    } catch (failure) {
      error.textContent = failure.message || "Το ανέβασμα απέτυχε. Τα επιλεγμένα αρχεία διατηρήθηκαν.";
    } finally {
      uploading = false;
      dialog.dataset.uploading = "false";
      input.disabled = closeButton.disabled = false;
      if (printButton) printButton.disabled = false;
      save.disabled = currentUsage === null;
      save.textContent = "Upload";
    }
  });
  await reload();
}


function appendPreventiveVisitHistoryLink(row, record) {
  if (!record.preventive_package_visit_id) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "preventive-pack-badge";
  const code = record.preventive_package_id
    ? "PP" + String(record.preventive_package_id).padStart(4, "0")
    : "Preventive Pack";
  button.textContent = code;
  button.title = "Άνοιγμα επίσκεψης και συνημμένων συντήρησης";
  button.setAttribute("aria-label", code + " · Άνοιγμα επίσκεψης και συνημμένων συντήρησης");
  button.addEventListener("click", event => {
    event.stopPropagation();
    openPreventivePackDetail(record.preventive_package_visit_id, code);
  });
  const reference = document.createElement("div");
  reference.className = "preventive-visit-reference";
  reference.appendChild(button);
  (row.querySelector(".asset-history-type-cell") || row.cells[2]).appendChild(reference);
}

function preventiveHistoryVisitKey(record) {
  return record.preventive_package_visit_id && !record.breakdown_id && !record.scheduled_maintenance_id
    ? String(record.preventive_package_visit_id) : null;
}

function collectPreventiveHistoryVisits(records) {
  const visits = new Map();
  for (const record of records) {
    const key = preventiveHistoryVisitKey(record);
    if (!key) continue;
    let group = visits.get(key);
    if (!group) {
      group = { visitId: key, first: record, records: [], tasks: new Set(), duration: 0, technicians: new Set() };
      visits.set(key, group);
    }
    group.records.push(record);
    group.tasks.add(record.task_id ?? record.task);
    group.duration += Number(record.duration_min) || 0;
    if (record.executed_by) group.technicians.add(record.executed_by);
  }
  return visits;
}

function createPreventiveHistoryVisitRow(group, assetView) {
  const record = group.first;
  const row = document.createElement("tr");
  row.className = "history-preventive";
  row.dataset.historyPrintExecutions = String(group.records.length);
  row.dataset.historyPrintTasks = String(group.tasks.size);
  row.dataset.historyPrintDuration = String(group.duration);
  const date = row.insertCell();
  date.textContent = new Date(record.executed_at).toLocaleDateString("el-GR");
  date.title = new Date(record.executed_at).toLocaleString("el-GR");
  if (!assetView) {
    const asset = row.insertCell();
    const name = document.createElement("strong");
    name.textContent = record.machine || "—";
    const context = document.createElement("small");
    context.textContent = [record.serial_number && "SN: " + record.serial_number, record.line].filter(Boolean).join(" | ");
    asset.append(name, document.createElement("br"), context);
  }
  const taskCell = row.insertCell();
  const title = document.createElement("div");
  title.className = "task-title preventive-history-heading";
  const badge = document.createElement("button");
  badge.type = "button";
  badge.className = "preventive-pack-badge";
  const code = record.preventive_package_id
    ? "PP" + String(record.preventive_package_id).padStart(4, "0") : "PP";
  badge.textContent = code;
  badge.title = "Άνοιγμα επίσκεψης συντήρησης";
  badge.addEventListener("click", event => {
    event.stopPropagation();
    openPreventivePackDetail(group.visitId, code);
  });
  const name = document.createElement("strong");
  name.textContent = record.preventive_package_title || "Preventive Pack";
  title.append(badge, name);
  const summary = document.createElement("small");
  const count = group.tasks.size;
  const minutes = group.duration;
  summary.textContent = count + " εργασίες · " + Number(minutes).toLocaleString("el-GR") + " min συνολικά";
  taskCell.append(title, summary);
  if (assetView) row.insertCell().textContent = "Preventive Pack";
  const technicians = row.insertCell();
  technicians.textContent = [...group.technicians].join(", ") || "—";
  technicians.title = "Τεχνικοί των εμφανιζόμενων εκτελέσεων";
  row.insertCell().textContent = "—";
  if (assetView) {
    const action = document.createElement("button");
    action.type = "button";
    action.className = "btn-secondary btn-sm";
    action.textContent = "View";
    action.addEventListener("click", () => openPreventivePackDetail(group.visitId, code));
    row.insertCell().appendChild(action);
  }
  return row;
}

async function undoActivePreventiveVisitTask(dialog, visitId, code, task) {
  if (dialog.dataset.uploading === "true") return;
  const due = new Date(task.prev_due_date);
  if (!Number.isFinite(due.getTime())) return;
  if (!confirm("Undo: " + task.task + "\n\nΗ εργασία θα επιστρέψει σε Planned.\nΠροθεσμία: " +
      due.toLocaleString("el-GR") + "\nΗ επιλεγμένη εκτέλεση θα αφαιρεθεί από το History.")) return;

  const controls = [...dialog.querySelectorAll("button, input, select")].map(control => [control, control.disabled]);
  dialog.dataset.uploading = "true";
  for (const [control] of controls) control.disabled = true;
  const status = dialog.querySelector(".preventive-pack-detail-status");
  const originalStatus = status.textContent;
  status.textContent = "Αναίρεση εκτέλεσης…";
  let saved = false;
  try {
    const viewerId = localStorage.getItem(TECHNICIAN_ID_STORAGE_KEY);
    const response = await fetch("/preventive-package-visits/" + encodeURIComponent(visitId) +
      "/tasks/" + task.id + "/undo?technician_id=" + encodeURIComponent(viewerId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ execution_id: task.execution_id })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Undo failed.");
    saved = true;
  } catch (error) {
    status.textContent = originalStatus;
    alert(error.message);
  } finally {
    dialog.dataset.uploading = "false";
    for (const [control, disabled] of controls) control.disabled = disabled;
  }
  if (!saved) return;

  await Promise.allSettled([loadTasks(), loadHistory(), loadCompletedKpi()]);
  if (state.currentAssetSerial && typeof buildAssetViewData === "function") {
    buildAssetViewData(state.currentAssetSerial);
    const assetOverlay = document.getElementById("assetViewOverlay");
    if (assetOverlay?.style.display !== "none") {
      const historyVisible = document.querySelector(".asset-history-table")?.style.display !== "none";
      if (historyVisible) renderAssetHistoryTable(state.assetHistoryTasks);
      else renderAssetTasksTable(state.assetActiveTasks);
    }
  }
  await openPreventivePackDetail(visitId, code);
}

/* New Task shortcuts. Existing canonical fields remain the sole save payload source. */
function newTaskLocalNow(){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
 return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function newTaskDay(offset){const date=new Date(newTaskLocalNow().slice(0,10)+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);}
function newTaskCompletionInstant(value){
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw Error('Enter both completion date and time.');
 const candidates=['+02:00','+03:00'].map(offset=>new Date(value+':00'+offset)).filter(date=>{
  if(!Number.isFinite(date.getTime()))return false;
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(part=>[part.type,part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`===value;
 });
 if(!candidates.length)throw Error('This completion time does not exist in Greece. Check the date and time.');
 if(candidates.length>1)throw Error('This time occurs twice at the clock change. Choose an unambiguous completion time.');
 return candidates[0];
}
function refreshNewTaskShortcuts(){
 const due=document.getElementById('nt-due'),raw=document.getElementById('nt-completed-date');
 document.querySelectorAll('#addTaskModal [data-nt-due-days]').forEach(button=>button.setAttribute('aria-pressed',String(due?.value===newTaskDay(Number(button.dataset.ntDueDays)))));
 const estimate=document.getElementById('nt-duration')?.value,use=document.getElementById('nt-use-estimate');
 if(use){use.disabled=!(Number(estimate)>0);use.textContent=Number(estimate)>0?'Use estimate ('+estimate+' min)':'Use estimate';}
 const hint=document.getElementById('nt-completion-hint');
 if(hint){
  let text='Greece time · Change the date and time independently.';
  if(!raw?.value&&(document.getElementById('nt-completed-day')?.value||document.getElementById('nt-completed-time')?.value))text='Enter both completion date and time.';
  if(raw?.value){try{if(newTaskCompletionInstant(raw.value)>Date.now())text='Completion is in the future. Adjust the time or use Now.';}catch(error){text=error.message;}}
  hint.textContent=text;
 }
}
function syncNewTaskCompletionParts(){
 const raw=document.getElementById('nt-completed-date'),day=document.getElementById('nt-completed-day'),time=document.getElementById('nt-completed-time');
 if(!raw||!day||!time)return;
 const now=newTaskLocalNow();raw.max=now;day.max=now.slice(0,10);day.value=raw.value?.slice(0,10)||'';time.value=raw.value?.slice(11,16)||'';
 refreshNewTaskShortcuts();
}
function initNewTaskPrefill(){
 if(document.getElementById('taskPlannedType')?.value!=='planned')return;
 const completed=document.getElementById('nt-record-completed')?.checked;
 const due=document.getElementById('nt-due'),raw=document.getElementById('nt-completed-date');
 if(!completed&&due&&!due.value)due.value=newTaskDay(0);
 if(completed&&raw&&!raw.value)raw.value=newTaskLocalNow();
 syncNewTaskCompletionParts();
}
document.addEventListener('click',event=>{
 const target=event.target instanceof Element?event.target.closest('#addTaskModal button'):null;if(!target)return;
 if(target.hasAttribute('data-nt-due-days')){
  const due=document.getElementById('nt-due');if(due){due.value=newTaskDay(Number(target.dataset.ntDueDays));due.dispatchEvent(new Event('input',{bubbles:true}));}
 }
 if(target.hasAttribute('data-nt-completion')){
  const raw=document.getElementById('nt-completed-date'),day=document.getElementById('nt-completed-day'),time=document.getElementById('nt-completed-time');
  if(raw&&day&&time)raw.value=target.dataset.ntCompletion==='now'?newTaskLocalNow():newTaskDay(target.dataset.ntCompletion==='yesterday'?-1:0)+'T'+(time.value||newTaskLocalNow().slice(11,16));
  syncNewTaskCompletionParts();
 }
 if(target.hasAttribute('data-nt-minutes')){
  const input=document.getElementById(target.dataset.ntTarget);if(input){input.value=target.dataset.ntMinutes;input.dispatchEvent(new Event('input',{bubbles:true}));}
 }
 if(target.id==='nt-use-estimate'){
  const actual=document.getElementById('nt-completed-duration'),estimate=document.getElementById('nt-duration')?.value;
  if(actual&&Number(estimate)>0){actual.value=estimate;actual.dispatchEvent(new Event('input',{bubbles:true}));}
 }
 refreshNewTaskShortcuts();
});
document.addEventListener('input',event=>{
 if(['nt-completed-day','nt-completed-time'].includes(event.target.id)){
  const day=document.getElementById('nt-completed-day')?.value,time=document.getElementById('nt-completed-time')?.value,raw=document.getElementById('nt-completed-date');
  if(raw)raw.value=day&&time?day+'T'+time:'';
 }
 if(['nt-due','nt-duration','nt-completed-date','nt-completed-day','nt-completed-time'].includes(event.target.id))refreshNewTaskShortcuts();
});
