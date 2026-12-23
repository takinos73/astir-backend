/* =====================
   PREVENTIVE LIBRARY – CONSTANTS
===================== */
const LIBRARY_STORAGE_KEY = "cmms_preventive_library_v1";

/* =====================
   DEFAULT PREVENTIVE LIBRARY
===================== */
const DEFAULT_LIBRARY = [
  {
    model: "PTC027",
    plans: [
      {
        section: "Feeder",
        unit: "-",
        task: "Lubricate moving parts",
        type: "Lubrication",
        frequency_hours: 168,
        duration_min: 30,
        notes: ""
      },
      {
        section: "Main Unit",
        unit: "-",
        task: "Visual inspection & tightening",
        type: "Inspection",
        frequency_hours: 720,
        duration_min: 45,
        notes: ""
      }
    ]
  },
  {
    model: "PMC250",
    plans: [
      {
        section: "Safety",
        unit: "-",
        task: "Check guards & sensors",
        type: "Safety",
        frequency_hours: 24,
        duration_min: 15,
        notes: ""
      }
    ]
  }
];

/* =====================
   STATE
===================== */
let libraryData = [];

document.addEventListener("DOMContentLoaded", () => {
  handleContextCustomInput({
    selectId: "pm-section",
    inputId: "pm-section-custom"
  });

  handleContextCustomInput({
    selectId: "pm-unit",
    inputId: "pm-unit-custom"
  });
});


/* =====================
   LOAD / SAVE
===================== */
function loadLibrary() {
  const raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
  if (raw) {
    libraryData = JSON.parse(raw);
  } else {
    libraryData = [...DEFAULT_LIBRARY];
    saveLibrary();
  }
}

function saveLibrary() {
  localStorage.setItem(
    LIBRARY_STORAGE_KEY,
    JSON.stringify(libraryData)
  );
}

function populateLibraryModels() {
  const select = document.getElementById("libraryModelSelect");
  if (!select) return;

  select.innerHTML = `<option value="">— Select model —</option>`;

  if (!Array.isArray(state.assetsData) || state.assetsData.length === 0) {
    console.warn("Library: assetsData not ready");
    return;
  }

  const models = [...new Set(
  state.assetsData
    .map(a => a.model)
    .filter(Boolean)
)]
.sort((a, b) =>
  a.localeCompare(b, "el", {
    sensitivity: "base"
  })
);

  models.forEach(model => {
    const opt = document.createElement("option");
    opt.value = model;
    opt.textContent = model;
    select.appendChild(opt);
  });

  console.log("Library models:", models);
}
function detectPreventiveRuleImpact({
  model,
  section,
  unit,
  task,
  frequency_hours,
  excludeAssetId
}) {
  if (!Array.isArray(state.tasksData) || !Array.isArray(state.assetsData)) {
    return { assets: 0, models: 0 };
  }

  const affectedAssetIds = new Set();
  const affectedModels = new Set();

  // normalize helpers
  const norm = v => (v ?? "").toString().trim().toUpperCase();

  state.tasksData.forEach(t => {
    if (!isPreventive(t)) return;

    // 🔒 frequency
    if (Number(t.frequency_hours) !== Number(frequency_hours)) return;

    // 🔒 task
    if (norm(t.task) !== norm(task)) return;

    // 🔒 section (allow empty / null = wildcard)
    if (section && norm(t.section) !== norm(section)) return;

    // 🔒 unit (allow empty / null = wildcard)
    if (unit && norm(t.unit) !== norm(unit)) return;

    // 🔒 exclude current asset
    if (t.asset_id === excludeAssetId) return;

    // 🔒 model check (via assetsData)
    const asset = state.assetsData.find(a => a.id === t.asset_id);
    if (!asset) return;

    if (model && norm(asset.model) !== norm(model)) return;

    affectedAssetIds.add(t.asset_id);
    affectedModels.add(asset.model);
  });

  return {
    assets: affectedAssetIds.size,
    models: affectedModels.size
  };
}

/* =====================
   OPEN ADD PREVENTIVE MODAL
===================== */
document.getElementById("addPreventiveBtn")?.addEventListener("click", e => {
   if (window.currentUserRole !== "admin") {
      e.preventDefault();
      alert("Admin only feature");
      return;
    }
  e.preventDefault();

  const overlay = document.getElementById("addPreventiveOverlay");
  if (!overlay) {
    console.warn("Add Preventive modal not found");
    return;
  }

  // Reset preventive form if exists
  overlay
    .querySelectorAll("input, textarea, select")
    .forEach(el => (el.value = ""));

  /* Clear any temporary Preventive attachment selection */
  resetPreventiveAttachments();

  // Default impact
  const impactSelect =
    document.getElementById("pm-impact");

  if (impactSelect) {
    impactSelect.value = "normal";
  }

  // Optional: mark context (useful later)
  overlay.dataset.mode = "preventive";

  overlay.style.display = "flex";

  // UX: focus first meaningful field
  overlay.querySelector("input, textarea, select")?.focus();
  populatePreventiveAssets();
  clearPreventiveAssetContext();

});
/* =====================
    UTILS
    ===================*/

function calculateBucketMonthlyLoad(plans) {
  let minutes = 0;

  plans.forEach(p => {
    const freq = Number(p.frequency_hours);
    const dur = Number(p.duration_min);

    if (!freq || !dur) return;

    const executionsPerMonth = (24 * 30) / freq;
    minutes += dur * executionsPerMonth;
  });

  return {
    tasks: plans.length,
    hours: (minutes / 60).toFixed(1)
  };
}

/* =====================
   RENDERING (WITH BUCKET GROUP HEADERS)
===================== */

function renderLibraryTable() {
  const model = document.getElementById("libraryModelSelect")?.value;
  const container = document.getElementById("libraryContent");
  if (!container) return;
  const entryForSummary = libraryData.find(e => e.model === model);
  const summaryPlans = Array.isArray(entryForSummary?.plans) ? entryForSummary.plans : [];
  document.getElementById("libraryTaskCount").textContent = model ? summaryPlans.length : "—";
  document.getElementById("libraryMonthlyLoad").textContent = model
    ? calculatePreventiveMonthlyLoad(summaryPlans).hours + " h" : "—";
  const search = document.getElementById("libraryTaskSearch");
  search.disabled = !summaryPlans.length;
  document.getElementById("libraryResults").textContent = "";

  if (!model) {
    container.innerHTML = `
      <div class="library-empty">
        Select an asset model to view its preventive plan
      </div>
    `;
    return;
  }

  const entry = libraryData.find(e => e.model === model);

  if (!entry || !Array.isArray(entry.plans) || entry.plans.length === 0) {
    container.innerHTML = `
      <div class="library-empty">
        No preventive plans defined for <strong>${model}</strong>
      </div>
    `;
    return;
  }

  // ✅ Sort by frequency ASC (numeric), then by section/task for stability
  const plansSorted = [...entry.plans].sort((a, b) => {
    const fa = Number(a.frequency_hours ?? 999999);
    const fb = Number(b.frequency_hours ?? 999999);
    if (fa !== fb) return fa - fb;

    const sa = (a.section || "").localeCompare(b.section || "", "el", { sensitivity: "base" });
    if (sa !== 0) return sa;

    return (a.task || "").localeCompare(b.task || "", "el", { sensitivity: "base" });
  });

  // ✅ Group by your existing bucket function
  const groups = new Map(); // bucket -> { label, className, rows: [] }

  plansSorted.forEach(r => {
    const freq = getFrequencyBucket(r.frequency_hours);
    const key = freq.bucket || "none";

    if (!groups.has(key)) {
      groups.set(key, {
        label: freq.label || "—",
        className: freq.className || "",
        rows: []
      });
    }

    groups.get(key).rows.push(r);
  });

  const load = calculatePreventiveMonthlyLoad(entry.plans);

const groupRowsHtml = Array.from(groups.values()).map(g => {
  const subtotal = calculateBucketMonthlyLoad(g.rows);

  const groupHeader = `
    <tr class="library-group-row">
      <td colspan="5">
        <div class="library-group-header ${g.className}">
          <span class="library-group-title">${g.label}</span>
          <span class="library-group-subtotal">
            ${subtotal.tasks} task${subtotal.tasks === 1 ? "" : "s"} · ~${subtotal.hours}h / month
          </span>
        </div>
      </td>
    </tr>
  `;

  const rowsHtml = g.rows.map(r => {
    const freq = getFrequencyBucket(r.frequency_hours);
/* =====================
   LIBRARY ROW
   Task cell includes optional attachment badge
===================== */

return `
  <tr>

    <td>
      ${r.section || "-"}
      ${
        r.unit
          ? `<br><small style="opacity:.4">${r.unit}</small>`
          : ""
      }
    </td>

    <td>
      <div>
        ${r.task}

        ${
          r.has_attachments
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
            : ""
        }
      </div>

      ${
        r.impact && r.impact !== "normal"
          ? `
            <div class="task-impact-wrap">
              <span class="task-impact-badge task-impact-${r.impact}">
                ${
                  r.impact === "safety"
                    ? "SAFETY"
                    : r.impact === "quality"
                    ? "QUALITY"
                    : "S + Q"
                }
              </span>
            </div>
          `
          : ""
      }
    </td>

    <td>
      <span class="library-frequency ${freq.className}" data-hours="${Number(r.frequency_hours) > 0 ? Number(r.frequency_hours) + " h" : ""}">${freq.label}</span>
    </td>

    <td>
      ${r.duration_min ?? "—"} min
    </td>

    <td class="library-actions">
      <button
        class="btn-ghost btn-sm edit-preventive-btn admin-only"
        aria-label="Edit preventive"
        title="Edit preventive"
        data-preventive='${encodeURIComponent(JSON.stringify(r))}'
      >
        ✏️
      </button>
    </td>

  </tr>
`;

  }).join("");

  return groupHeader + rowsHtml;
}).join("");

  container.innerHTML = `
    <!-- PRINT HEADER (PRINT ONLY) -->
    <div class="print-only">
      <h2>Preventive Maintenance Plan</h2>
      <div>
        Model: <strong>${model}</strong>
      </div>
      <div>
        Generated: ${new Date().toLocaleDateString()}
      </div>
    </div>

    <div class="library-load ${load.status}">
      <span>
        ⏱ Monthly preventive workload:
        <strong>${load.hours} h</strong>
        (${load.tasksPerMonth} tasks)
      </span>
      <span class="library-load-status">
        ${
          load.status === "ok"
            ? "🟢 Balanced"
            : load.status === "heavy"
            ? "🟠 Heavy"
            : "🔴 Overloaded"
        }
      </span>
    </div>

    <table class="library-table">
      <thead>
        <tr>
          <th>Section</th>
          <th>Task</th>
          <th>Frequency</th>
          <th>Duration</th>
          <th style="width:60px;"></th>
        </tr>
      </thead>
      <tbody>
        ${groupRowsHtml}
      </tbody>
    </table>
  `;

  /* =====================
   LIBRARY BUCKET COLLAPSE / EXPAND
===================== */

container.querySelectorAll(".library-group-header").forEach(header => {
  header.addEventListener("click", () => {
    const row = header.closest("tr");
    if (!row) return;

    let next = row.nextElementSibling;
    const collapsed = row.classList.toggle("collapsed");

    while (next && !next.classList.contains("library-group-row")) {
      next.style.display = collapsed ? "none" : "";
      next = next.nextElementSibling;
    }
  });
});
const rules320 = state.tasksData.filter(t =>
  t.frequency_hours === 320 &&
  t.is_planned === true &&
  t.deleted_at == null
);

console.table(
  rules320.map(t => ({
    task: t.task,
    section: t.section,
    unit: t.unit,
    freq: t.frequency_hours,
    duration: t.duration_min
  }))
);
applyRoleVisibility();
filterLibraryTasks();

}

/* =====================
   HELPERS
===================== */

function formatFrequency(hours) {
  if (!hours) return "—";
  if (hours % 720 === 0) return `${hours / 720} mo`;
  if (hours % 168 === 0) return `${hours / 168} wk`;
  if (hours % 24 === 0) return `${hours / 24} d`;
  return `${hours} h`;
}

function getContextValue(selectId, customInputId) {
  const select = document.getElementById(selectId);
  const custom = document.getElementById(customInputId);

  if (!select) return null;

  if (select.value === "__new__") {
    return custom?.value?.trim() || null;
  }

  return select.value || null;
}

/* =====================
   EVENTS
===================== */
document
  .getElementById("libraryModelSelect")
  ?.addEventListener("change", () => {
    if (isModernLibrary()) document.getElementById("libraryTaskSearch").value = "";
    renderLibraryTable();
  });

/* =====================
   INIT
===================== */
document.addEventListener("DOMContentLoaded", () => {
  loadLibrary();
  // Model options are populated on Library entry after the asset read.
  if (state.assetsData?.length) populateLibraryModels();
  renderLibraryTable();
});

/* =====================
   GENERATE LIBRARY FROM LIVE TASKS
===================== */

function generateLibraryFromTasks() {

  if (
    !Array.isArray(state.tasksData) ||
    state.tasksData.length === 0
  ) {
    alert(
      "No tasks available to generate library"
    );
    return;
  }


  /* =====================
     PRESERVE SELECTED MODEL
  ===================== */

  const modelSelect =
    document.getElementById(
      "libraryModelSelect"
    );


  const currentModel =
    modelSelect?.value || "";


  const map = {};


  state.tasksData.forEach(t => {

    /* =====================
       PREVENTIVE TASKS ONLY
    ===================== */

    if (
      t.is_planned !== true ||
      !t.frequency_hours ||
      !t.machine_name
    ) {
      return;
    }


    /* machine_name is the model used by the Library */
    const model =
      t.machine_name;


    if (!map[model]) {
      map[model] = [];
    }


    /* =====================================================
       NORMALIZED VALUES

       IMPORTANT:
       Use the SAME normalized values both for:
       - duplicate comparison
       - stored Library rule

       This prevents blank values such as unit=""
       from becoming "-" only after the comparison.
    ===================================================== */

    const normalizedSection =
      t.section || "-";

    const normalizedUnit =
      t.unit || "-";

    const normalizedType =
      t.type || "Preventive";

    const normalizedImpact =
      t.impact || "normal";

    const normalizedDuration =
      Number(
        t.duration_min || 0
      );

    const normalizedFrequency =
      Number(
        t.frequency_hours
      );


    /* =====================
       AVOID DUPLICATE RULES
    ===================== */

    const exists =
      map[model].some(p =>

        p.section ===
          normalizedSection &&

        p.unit ===
          normalizedUnit &&

        p.task ===
          t.task &&

        Number(
          p.frequency_hours
        ) ===
          normalizedFrequency &&

        Number(
          p.duration_min || 0
        ) ===
          normalizedDuration &&

        (p.type || "Preventive") ===
          normalizedType &&

        (p.impact || "normal") ===
          normalizedImpact

      );


    if (exists) {
      return;
    }

    /* =====================
      ADD UNIQUE RULE

      IMPORTANT:
      Keep the model inside the Library rule itself.
      Edit Preventive and shared attachments need it
      to resolve all affected Preventive Task IDs.
    ===================== */

    map[model].push({

      /* Asset model */
      model:
        model,

      section:
        normalizedSection,

      unit:
        normalizedUnit,

      task:
        t.task,

      type:
        normalizedType,

      frequency_hours:
        normalizedFrequency,

      duration_min:
        t.duration_min ?? null,

      impact:
        normalizedImpact,

      notes:
        t.notes || "",

      /* Shared Preventive attachment indicator */
      has_attachments:
        Boolean(
          t.has_preventive_attachments
        )

    });


  });


  /* =====================
     BUILD LIBRARY DATA
  ===================== */

  libraryData =
    Object.entries(map).map(
      ([model, plans]) => ({
        model,
        plans
      })
    );


  saveLibrary();


  /* =====================
     REBUILD MODEL DROPDOWN
  ===================== */

  populateLibraryModels();


  /* =====================
     RESTORE MODEL SELECTION
  ===================== */

  if (
    modelSelect &&
    currentModel &&
    [...modelSelect.options].some(
      opt =>
        opt.value === currentModel
    )
  ) {

    modelSelect.value =
      currentModel;

  }


  /* =====================
     RE-RENDER LIBRARY
  ===================== */

  renderLibraryTable();

}

function renderLibrarySummary(plans) {
  const wrap = document.getElementById("librarySummary");
  const out = document.getElementById("libraryMonthlyWorkload");

  if (!wrap || !out || !Array.isArray(plans) || plans.length === 0) {
    if (wrap) wrap.style.display = "none";
    return;
  }

  let totalMinutes = 0;

  plans.forEach(p => {
    if (!p.frequency_hours || !p.duration_min) return;

    const runsPerMonth = 720 / Number(p.frequency_hours);
    if (runsPerMonth > 0 && Number.isFinite(runsPerMonth)) {
      totalMinutes += runsPerMonth * Number(p.duration_min);
    }
  });

  const hours = totalMinutes / 60;

  out.textContent =
    hours >= 1
      ? `~${hours.toFixed(1)} hours`
      : `${Math.round(totalMinutes)} min`;

  wrap.style.display = "block";
}

/* =====================
   PREVENTIVE LOAD INTELLIGENCE
   - Calculates monthly workload for preventive plans
   - Input: plans[] (from library or extracted tasks)
   - Output: { hours, minutes, tasksPerMonth, status }
===================== */
function calculatePreventiveMonthlyLoad(plans = []) {
  if (!Array.isArray(plans) || plans.length === 0) {
    return {
      hours: 0,
      minutes: 0,
      tasksPerMonth: 0,
      status: "ok"
    };
  }

  const HOURS_PER_MONTH = 24 * 30;

  let totalMinutes = 0;
  let totalRuns = 0;

  plans.forEach(p => {
    const freq = Number(p.frequency_hours);
    const dur = Number(p.duration_min);

    if (!freq || freq <= 0) return;
    if (!dur || dur <= 0) return;

    const runsPerMonth = HOURS_PER_MONTH / freq;

    totalRuns += runsPerMonth;
    totalMinutes += runsPerMonth * dur;
  });

  const totalHours = totalMinutes / 60;

  // 🎯 Load status (tunable thresholds)
  let status = "ok";
  if (totalHours >= 20) status = "overload";
  else if (totalHours >= 8) status = "heavy";

  return {
    hours: Number(totalHours.toFixed(1)),
    minutes: Math.round(totalMinutes),
    tasksPerMonth: Math.round(totalRuns),
    status
  };
}

function getFrequencyBucket(hours) {
  if (!hours) {
    return {
      label: "—",
      bucket: "none",
      className: ""
    };
  }

  const h = Number(hours);

  // Weekly (~180h)
  if (h <= 240) {
    return {
      label: "Weekly",
      bucket: "weekly",
      className: "freq-weekly"
    };
  }

  // Bi-Weekly (~360h)
  if (h <= 400) {
    return {
      label: "Bi-Weekly",
      bucket: "biweekly",
      className: "freq-biweekly"
    };
  }

  // Monthly (~480h)
  if (h <= 600) {
    return {
      label: "Monthly",
      bucket: "monthly",
      className: "freq-monthly"
    };
  }

  // Bi-Monthly (~720h)
  if (h <= 800) {
    return {
      label: "Bi-Monthly",
      bucket: "bimonthly",
      className: "freq-bimonthly"
    };
  }

  // Quarterly (~1440)
  if (h <= 1500) {
    return {
      label: "Quarterly",
      bucket: "quarterly",
      className: "freq-quarterly"
    };
  }

  // Semi-Annual (~2160)
  if (h <= 3000) {
    return {
      label: "Semi-Annual",
      bucket: "semiannual",
      className: "freq-semiannual"
    };
  }

  // Annual (~8140h+)
  if (h <= 9000) {
    return {
      label: "Annual",
      bucket: "annual",
      className: "freq-annual"
    };
  }

  return {
    label: "Long-Term",
    bucket: "longterm",
    className: "freq-longterm"
  };
}

function getFrequencySortOrder(hours) {
  if (!hours) return 99;

  const h = Number(hours);

  if (h <= 200) return 1;       // Weekly
  if (h <= 400) return 2;       // Bi-Weekly
  if (h <= 800) return 3;       // Monthly
  if (h <= 1600) return 4;      // Bi-Monthly
  if (h <= 2400) return 5;      // Quarterly
  if (h <= 4500) return 6;      // Semi-Annual
  if (h <= 9000) return 7;      // Annual

  return 8;
}

/* =====================
   PREVENTIVE MODAL – CLOSE
===================== */
function closePreventiveModal() {
  const overlay = document.getElementById("addPreventiveOverlay");
  if (!overlay) return;

  overlay.style.display = "none";

  // Optional cleanup (safe)
  clearPreventiveErrors?.();
}

/* =====================
   SAVE PREVENTIVE (POST)

   Supports:
   - Single Preventive
   - Apply to All
   - Shared Preventive attachments
===================== */

document .getElementById("savePreventiveBtn")
  ?.addEventListener("click", async () => {

    clearPreventiveErrors();


    /* =====================
       FORM VALUES
    ===================== */

    const assetId =
      getVal("pm-asset");

    const taskText =
      getVal("pm-task");

    const freqValue =
      Number(
        getVal("pm-frequency-value")
      );

    const freqUnit =
      getVal("pm-frequency-unit");

    const firstDue =
      getVal("pm-first-due");


    let hasError =
      false;


    /* =====================
       VALIDATION
    ===================== */

    if (!assetId) {

      setPreventiveError(
        "pm-asset",
        "Asset is required"
      );

      hasError =
        true;

    }


    if (!taskText) {

      setPreventiveError(
        "pm-task",
        "Task description is required"
      );

      hasError =
        true;

    }


    if (
      !Number.isFinite(freqValue) ||
      freqValue <= 0
    ) {

      setPreventiveError(
        "pm-frequency-value",
        "Frequency must be greater than 0"
      );

      hasError =
        true;

    }


    if (!freqUnit) {

      setPreventiveError(
        "pm-frequency-unit",
        "Frequency unit is required"
      );

      hasError =
        true;

    }


    if (!firstDue) {

      setPreventiveError(
        "pm-first-due",
        "First due date is required"
      );

      hasError =
        true;

    }


    const applyScope = getVal("pm-apply-scope");
    if (!["asset", "model"].includes(applyScope)) {
      setPreventiveError("pm-apply-scope", "Select where this rule should apply");
      hasError = true;
    }

    if (hasError) {
      return;
    }


    /* =====================
       FREQUENCY
       NORMALIZED TO HOURS
    ===================== */

    const frequency_hours =
      freqUnit === "hours"
        ? freqValue
        : freqValue * 24;


    /* =====================================================
       KEEP SELECTED ATTACHMENTS

       Copy the array before any modal reset.
    ===================================================== */

    const attachmentFiles =
      [
        ...preventiveAttachmentFiles
      ];


    /* =====================
       ASSET / MODEL
    ===================== */

    const selectedAsset =
      state.assetsData.find(
        a =>
          String(a.id) ===
          String(assetId)
      );


    const model =
      selectedAsset?.model ||
      document
        .getElementById(
          "libraryModelSelect"
        )
        ?.value ||
      null;


    if (!model) {

      alert(
        "Asset model not found"
      );

      return;

    }


    const sameModelAssets =
      state.assetsData.filter(
        a =>
          a.model === model
      );


    /* =====================================================
       APPLY TO ALL ASSETS OF SAME MODEL
    ===================================================== */

    if (applyScope === "model") {

        try {

          const sectionValue =
            getContextValue(
              "pm-section",
              "pm-section-custom"
            );


          const unitValue =
            getContextValue(
              "pm-unit",
              "pm-unit-custom"
            );


          /* =====================
             APPLY PREVENTIVE RULE
          ===================== */

          const affectedTaskIds =
            await applyPreventiveRule({
              model,
              section:
                sectionValue,
              task:
                taskText,
              frequency_hours,
              first_due:
                firstDue,
              unit:
                unitValue,
              type:
                getVal("pm-type") ||
                null,
              duration_min:
                Number(
                  getVal("pm-duration")
                ) ||
                null,
              impact:
                getVal("pm-impact") ||
                "normal",
              notes:
                getVal("pm-notes") ||
                null
            });

          console.log(
            "PREVENTIVE APPLY-TO-ALL TASK IDS:",
            affectedTaskIds
          );


          /* =====================================================
             SHARED ATTACHMENT UPLOAD

             Important:
             One physical file is uploaded once
             and linked to ALL affected Preventive Tasks.
          ===================================================== */

          if (
            attachmentFiles.length > 0
          ) {

            try {

              await uploadPreventiveAttachments(
                affectedTaskIds,
                attachmentFiles
              );

            } catch (
              attachmentErr
            ) {

              /*
                IMPORTANT:
                The Preventive rule already exists.

                Do NOT throw here because retrying
                the Save action could create unwanted
                duplicate work.
              */

              console.error(
                "PREVENTIVE ATTACHMENT UPLOAD ERROR:",
                attachmentErr
              );


              alert(
                `Preventive rule was created successfully, ` +
                `but the attachment upload failed:\n\n` +
                `${attachmentErr.message}`
              );

            }

          }


          /* =====================
             EXISTING REFRESH
          ===================== */

          if (
            typeof loadTasks ===
            "function"
          ) {

            await loadTasks();

          }


          if (
            typeof generateLibraryFromTasks ===
            "function"
          ) {

            generateLibraryFromTasks();

          }


          /* Clear temporary attachment selection */
          resetPreventiveAttachments();


          closePreventiveModal();


          alert(
            `✔ Preventive rule created\n\n` +
            `Applied to ${sameModelAssets.length} assets (model ${model})`
          );


          return;


        } catch (err) {

          console.error(
            "APPLY PREVENTIVE RULE ERROR:",
            err
          );


          alert(
            err.message
          );


          return;

        }

    }


    /* =====================================================
       SINGLE-ASSET PREVENTIVE
    ===================================================== */

    const payload = {

      asset_id:
        assetId,

      section:
        getContextValue(
          "pm-section",
          "pm-section-custom"
        ),

      unit:
        getContextValue(
          "pm-unit",
          "pm-unit-custom"
        ),

      task:
        taskText,

      type:
        getVal("pm-type") ||
        null,

      impact:
        getVal("pm-impact") ||
        "normal",

      notes:
        getVal("pm-notes") ||
        null,

      is_planned:
        true,

      status:
        "Planned",

      due_date:
        firstDue,

      duration_min:
        Number(
          getVal("pm-duration")
        ) ||
        null,

      frequency_hours

    };


    try {

      /* =====================
         CREATE PREVENTIVE
      ===================== */

      const res =
        await fetch(
          `${API}/preventives`,
          {
            method:
              "POST",

            headers: {
              "Content-Type":
                "application/json"
            },

            body:
              JSON.stringify(
                payload
              )
          }
        );


      const result =
        await res
          .json()
          .catch(
            () => ({})
          );


      if (!res.ok) {

        throw new Error(
          result?.error ||
          "Failed to create preventive"
        );

      }


      /* =====================
         CREATED TASK ID
      ===================== */

      const createdPreventiveId =
        Number(
          result?.preventive?.id
        );


      if (
        !Number.isInteger(
          createdPreventiveId
        ) ||
        createdPreventiveId <= 0
      ) {

        throw new Error(
          "Preventive created but returned Task ID is invalid"
        );

      }


      console.log(
        "SINGLE PREVENTIVE TASK ID:",
        createdPreventiveId
      );


      /* =====================================================
         SINGLE PREVENTIVE ATTACHMENT UPLOAD
      ===================================================== */

      if (
        attachmentFiles.length > 0
      ) {

        try {

          await uploadPreventiveAttachments(
            [
              createdPreventiveId
            ],
            attachmentFiles
          );

        } catch (
          attachmentErr
        ) {

          /*
            IMPORTANT:
            The Preventive already exists.

            Do NOT fail the whole creation flow
            and do NOT create the task again.
          */

          console.error(
            "PREVENTIVE ATTACHMENT UPLOAD ERROR:",
            attachmentErr
          );


          alert(
            `Preventive was created successfully, ` +
            `but the attachment upload failed:\n\n` +
            `${attachmentErr.message}`
          );

        }

      }


      /* =====================
         EXISTING REFRESH
      ===================== */

      if (
        typeof loadTasks ===
        "function"
      ) {

        await loadTasks();

      }


      /* Clear temporary attachments */
      resetPreventiveAttachments();


      closePreventiveModal();


      document
        .querySelectorAll(
          "#addPreventiveOverlay input, " +
          "#addPreventiveOverlay textarea, " +
          "#addPreventiveOverlay select"
        )
        .forEach(
          el =>
            (
              el.value = ""
            )
        );


      if (
        typeof loadPreventiveLibrary ===
        "function"
      ) {

        loadPreventiveLibrary();

      }


    } catch (err) {

      console.error(
        "SAVE PREVENTIVE ERROR:",
        err
      );


      alert(
        err.message
      );

    }

  });

function setPreventiveError(fieldId, message) {
  const field = document.getElementById(fieldId);
  if (!field) return;

  field.classList.add("field-error");

  let msg = field.parentElement.querySelector(".field-error-msg");
  if (!msg) {
    msg = document.createElement("div");
    msg.className = "field-error-msg";
    field.parentElement.appendChild(msg);
  }

  msg.textContent = message;
}

function clearPreventiveErrors() {
  document
    .querySelectorAll(".field-error")
    .forEach(el => el.classList.remove("field-error"));

  document
    .querySelectorAll(".field-error-msg")
    .forEach(el => el.remove());
}

// Scope is explicit; Cancel closes the form and never chooses single-asset creation.
function updatePreventiveApplyScope(reset = false) {
  const select = document.getElementById("pm-apply-scope");
  const hint = document.getElementById("pm-apply-scope-hint");
  const allOption = select?.querySelector('option[value="model"]');
  if (!select || !hint || !allOption) return;
  const selectedId = document.getElementById("pm-asset")?.value;
  const asset = (state.assetsData || []).find(item => String(item.id) === String(selectedId));
  const matches = asset ? state.assetsData.filter(item => item.model === asset.model) : [];
  allOption.disabled = !asset || matches.length < 2;
  allOption.textContent = asset
    ? "All assets of the same model (" + matches.length + ")"
    : "All assets of the same model";
  if (reset || !["asset", "model"].includes(select.value) || allOption.disabled) select.value = "asset";
  hint.textContent = !asset ? "Select an asset to see the available scope."
    : select.value === "model"
      ? matches.length + " assets · " + asset.model + " · Existing work order due dates are preserved."
      : "Only " + [asset.name, asset.model, "SN " + asset.serial_number].filter(Boolean).join(" · ");
}
document.getElementById("pm-apply-scope")?.addEventListener("change", () => updatePreventiveApplyScope());

function populatePreventiveAssets() {
  const sel = document.getElementById("pm-asset");
  if (!sel) return;

  sel.innerHTML = `<option value="">Select Asset</option>`;

  if (!Array.isArray(state.assetsData)) return;

    state.assetsData.forEach(a => {
    const opt = document.createElement("option");
    opt.value = a.id;
    opt.textContent = `${a.model} • SN ${a.serial_number}`;
    opt.dataset.line = a.line || "";
    opt.dataset.model = a.model || "";
    opt.dataset.serial = a.serial_number || "";
    sel.appendChild(opt);
  });
  updatePreventiveApplyScope(true);
}

// =====================
// POPULATE SECTION / UNIT FROM TASKS (BY MODEL)
// =====================
function populateContextDropdown({
  model,
  field,
  selectId,
  allLabel,
  newLabel
}) {
  const select = document.getElementById(selectId);
  if (!select) return;

  select.innerHTML = "";

  const optAll = document.createElement("option");
  optAll.value = "";
  optAll.textContent = allLabel || "All";
  select.appendChild(optAll);

  if (!model || !Array.isArray(state.tasksData)) return;

  const values = Array.from(
    new Set(
      state.tasksData
        .filter(t => t.machine_name === model)
        .map(t => (t[field] || "").toString().trim())
        .filter(v => v !== "")
    )
  ).sort((a, b) => a.localeCompare(b, "el"));

  values.forEach(val => {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val;
    select.appendChild(opt);
  });

  if (values.length > 0) {
    const sep = document.createElement("option");
    sep.disabled = true;
    sep.textContent = "──────────";
    select.appendChild(sep);
  }

  const optNew = document.createElement("option");
  optNew.value = "__new__";
  optNew.textContent = newLabel || "➕ New";
  select.appendChild(optNew);

  console.log(`[populateContextDropdown] ${field}:`, values);
}

// =====================
// ASSET CHANGE HANDLER
// =====================

document.getElementById("pm-asset")?.addEventListener("change", e => {
  updatePreventiveApplyScope(true);

  const sel = e.target;
  const opt = sel.options[sel.selectedIndex];

  if (!opt || !opt.value) {
    clearPreventiveAssetContext();
    return;
  }

  const model = opt.dataset.model;

  // AUTO-FILL
  setVal("pm-line", opt.dataset.line || "");
  setVal("pm-machine", model || "");
  setVal("pm-serial", opt.dataset.serial || "");
  lockPreventiveAssetFields(true);

  // SECTION
  populateContextDropdown({
    model,
    field: "section",
    selectId: "pm-section",
    allLabel: "All sections",
    newLabel: "➕ New section…"
  });

  // UNIT
  populateContextDropdown({
    model,
    field: "unit",
    selectId: "pm-unit",
    allLabel: "All units",
    newLabel: "➕ New unit…"
  });
});

function setVal(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value || "";
}

function lockPreventiveAssetFields(lock) {
  ["pm-line", "pm-machine", "pm-serial"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;

    el.disabled = lock;
    el.classList.toggle("locked", lock);
  });
}

function clearPreventiveAssetContext() {
  setVal("pm-line", "");
  setVal("pm-machine", "");
  setVal("pm-serial", "");
  lockPreventiveAssetFields(false);
}
/* =====================
   EDIT PREVENTIVE – CLICK HANDLER
===================== */

document.addEventListener("click", e => {
  const btn = e.target.closest(".edit-preventive-btn");
  if (!btn) return;

  e.stopPropagation();

  let preventive;
  try {
    preventive = JSON.parse(
      decodeURIComponent(btn.dataset.preventive)
    );
  } catch (err) {
    console.error("Failed to parse preventive data", err);
    alert("Cannot open preventive (invalid data)");
    return;
  }

  openEditPreventiveModal(preventive);
});
/* =====================
   OPEN + PREFILL EDIT PREVENTIVE MODAL
===================== */

function openEditPreventiveModal(preventive) {
  console.log("Preventive object:", preventive);
  if (!preventive) return;

  // Keep reference for save step later
  window.currentEditPreventive = preventive;

  // 🔍 Update affected assets info (requires model on preventive)
  updatePreventiveAffectedInfo(preventive);

  // =====================
  // CONTEXT (READ-ONLY)
  // =====================
  const assetModelEl = document.getElementById("ep-asset-model");
  const sectionLabelEl = document.getElementById("ep-section");
  const freqLabelEl = document.getElementById("ep-frequency-label");

  if (assetModelEl) {
    assetModelEl.textContent = preventive.model || "—";
  }

  if (sectionLabelEl) {
    sectionLabelEl.textContent = preventive.section || "—";
  }

  if (freqLabelEl) {
    freqLabelEl.textContent =
      preventive.frequency_hours
        ? `${preventive.frequency_hours} h`
        : "—";
  }

  // =====================
  // FORM FIELDS
  // =====================
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? "";
  };

  setVal("ep-task", preventive.task);
  setVal("ep-type", preventive.type);
  setVal("ep-impact", preventive.impact || "normal");
  setVal("ep-unit", preventive.unit);
  setVal("ep-frequency", preventive.frequency_hours);
  setVal("ep-duration", preventive.duration_min);
  setVal("ep-notes", preventive.notes);

  /* =====================
    SHOW MODAL
  ===================== */

  const overlay =
    document.getElementById(
      "editPreventiveOverlay"
    );


  if (overlay) {

    /* Reset temporary attachment edit state */
    resetEditPreventiveAttachments();


    overlay.style.display =
      "flex";


    /* Load existing shared attachments */
    loadEditPreventiveAttachments(
      window.currentEditPreventive
    );

  }


  /* UX polish */
  document
    .getElementById(
      "ep-task"
    )
    ?.focus();
}

/* =====================
   CLOSE EDIT PREVENTIVE MODAL
===================== */

function closeEditPreventiveModal() {

  const overlay =
    document.getElementById(
      "editPreventiveOverlay"
    );


  if (overlay) {

    overlay.style.display =
      "none";

  }


  /* Clear unsaved attachment changes */
  resetEditPreventiveAttachments();


  window.currentEditPreventive =
    null;

}

/* =====================
   VALIDATE EDIT PREVENTIVE
===================== */

function validateEditPreventive() {
  clearPreventiveErrors();

  let valid = true;

  const task = getVal("ep-task");
  const frequency = Number(getVal("ep-frequency"));
  const duration = Number(getVal("ep-duration"));

  // =====================
  // REQUIRED: TASK
  // =====================
  if (!task) {
    setPreventiveError("ep-task", "Task description is required");
    valid = false;
  }

  // =====================
  // REQUIRED: FREQUENCY
  // =====================
  if (!Number.isFinite(frequency) || frequency <= 0) {
    setPreventiveError(
      "ep-frequency",
      "Frequency must be a number greater than 0 (hours)"
    );
    valid = false;
  }

  // =====================
  // OPTIONAL BUT VALIDATED: DURATION
  // =====================
  if (getVal("ep-duration") && (!Number.isFinite(duration) || duration <= 0)) {
    setPreventiveError(
      "ep-duration",
      "Duration must be a positive number (minutes)"
    );
    valid = false;
  }

  return valid;
}


/* =========================================================
   SAVE EDIT PREVENTIVE

   Flow:
   1. Validate
   2. Update current rule in memory
   3. Confirm Apply-to-All
   4. Apply existing Preventive rule logic
   5. Delete attachments marked for removal
   6. Upload new attachments once
   7. Link new files to all affected Preventive Tasks
========================================================= */

document
  .getElementById("saveEditPreventiveBtn")
  ?.addEventListener(
    "click",
    async () => {

      if (
        !window.currentEditPreventive
      ) {

        alert(
          "No preventive selected"
        );

        return;

      }


      /* =====================
         VALIDATION
      ===================== */

      if (
        !validateEditPreventive()
      ) {
        return;
      }


      /* =====================================================
         UPDATE RULE IN MEMORY

         Existing business logic remains unchanged.
      ===================================================== */

      window.currentEditPreventive = {

        ...window.currentEditPreventive,

        task:
          getVal("ep-task"),

        type:
          getVal("ep-type") ||
          null,

        impact:
          getVal("ep-impact") ||
          "normal",

        unit:
          getVal("ep-unit") ||
          null,

        frequency_hours:
          Number(
            getVal("ep-frequency")
          ),

        duration_min:
          getVal("ep-duration")
            ? Number(
                getVal("ep-duration")
              )
            : null,

        notes:
          getVal("ep-notes") ||
          null

      };


      /* =====================
         AFFECTED ASSETS
      ===================== */

      const affectedCount =
        Number(
          document
            .getElementById(
              "ep-affected-count"
            )
            ?.textContent
        ) || 0;


      if (
        affectedCount > 0
      ) {

        const ok =
          confirm(
            `This preventive rule applies to ${affectedCount} assets.\n\n` +
            `Apply changes to all future work orders?`
          );


        if (!ok) {
          return;
        }

      }


      try {

        /* =====================================================
           APPLY EXISTING PREVENTIVE RULE

           NEW:
           We retain returned affected Task IDs
           for shared attachment linking.
        ===================================================== */

        const affectedTaskIds =
          await applyPreventiveRule(
            window.currentEditPreventive
          );


        /* =====================================================
           DELETE REMOVED ATTACHMENTS

           Each shared attachment is deleted once.
           Cascade removes all Task links.
        ===================================================== */

        for (
          const attachmentId of
          editPreventiveAttachmentsToDelete
        ) {

          const deleteResponse =
            await fetch(
              `${API}/preventive-attachments/${attachmentId}`,
              {
                method:
                  "DELETE"
              }
            );


          const deleteData =
            await deleteResponse
              .json()
              .catch(
                () => ({})
              );


          if (
            !deleteResponse.ok
          ) {

            throw new Error(
              deleteData?.error ||
              `Failed to delete attachment ${attachmentId}`
            );

          }

        }


        /* =====================================================
           UPLOAD NEW / REPLACEMENT ATTACHMENTS

           Physical file uploaded once.
           Linked to every affected Preventive Task.
        ===================================================== */

        if (
          editPreventiveAttachmentFiles.length >
          0
        ) {

          await uploadPreventiveAttachments(
            affectedTaskIds,
            editPreventiveAttachmentFiles
          );

        }


        /* =====================
           REFRESH
        ===================== */

        if (
          typeof loadTasks ===
          "function"
        ) {

          await loadTasks();

        }


        if (
          typeof loadHistory ===
          "function"
        ) {

          await loadHistory();

        }


        if (
          typeof generateLibraryFromTasks ===
          "function"
        ) {

          generateLibraryFromTasks();

        }


        closeEditPreventiveModal();


        alert(
          "✔ Preventive rule updated successfully"
        );


      } catch (err) {

        console.error(
          "EDIT PREVENTIVE ERROR:",
          err
        );


        alert(
          err.message
        );

      }

    }
  );
  
document
  .getElementById("disablePreventiveBtn")
  ?.addEventListener("click", async () => {

    if (!window.currentEditPreventive) {
      alert("No preventive rule selected");
      return;
    }

    const rule = window.currentEditPreventive;

    const model =
      rule.model ||
      document.getElementById("libraryModelSelect")?.value;

    if (!model) {
      alert("Asset model is required");
      return;
    }

    // Normalize unit
    const unit =
      rule.unit && rule.unit !== "-"
        ? rule.unit
        : null;

    // =====================
    // 1️⃣ PREVIEW AFFECTED ASSETS
    // =====================
    let affected = 0;

    try {

      console.log("DELETE PREVIEW PAYLOAD:", {
        model,
        section: rule.section,
        task: rule.task,
        unit,
        frequency_hours: rule.frequency_hours
      });

      const res = await fetch(
        `${API}/preventives/delete-rule/preview`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-cmms-role": window.currentUserRole
          },
          body: JSON.stringify({
            model,
            section: rule.section,
            task: rule.task,
            unit,
            frequency_hours: rule.frequency_hours
          })
        }
      );

      if (!res.ok) {
        const err = await res.json();
        throw new Error(
          err.error || "Preview failed"
        );
      }

      const data = await res.json();

      console.log(
        "DELETE PREVIEW RESPONSE:",
        data
      );

      affected =
        Number(data.affected_assets) || 0;

    } catch (err) {

      console.error(
        "DELETE PREVIEW ERROR:",
        err
      );

      alert(err.message);
      return;
    }

    // =====================
    // 2️⃣ CONFIRM
    // =====================
    const msg =
      affected > 0
        ? `⚠️ This preventive rule will be removed from ${affected} assets.\n\nOnly future preventive work orders will be affected.\n\nProceed?`
        : `ℹ️ This preventive rule is not applied to any assets.\n\nDisabling it will prevent future use.\n\nProceed?`;

    if (!confirm(msg)) {
      return;
    }

    // =====================
    // 3️⃣ SOFT DELETE
    // =====================
    try {

      console.log("DELETE RULE PAYLOAD:", {
        model,
        section: rule.section,
        task: rule.task,
        unit,
        frequency_hours: rule.frequency_hours
      });

      const res = await fetch(
        `${API}/preventives/delete-rule`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "x-cmms-role": window.currentUserRole
          },
          body: JSON.stringify({
            model,
            section: rule.section,
            task: rule.task,
            unit,
            frequency_hours: rule.frequency_hours
          })
        }
      );

      if (!res.ok) {
        const err = await res.json();

        throw new Error(
          err.error || "Delete failed"
        );
      }

      const data = await res.json();

      console.log(
        "DELETE RULE RESPONSE:",
        data
      );

      // =====================
      // REFRESH
      // =====================
      if (
        typeof loadTasks === "function"
      ) {
        await loadTasks();
      }

      if (
        typeof generateLibraryFromTasks ===
        "function"
      ) {
        generateLibraryFromTasks();
      }

      closeEditPreventiveModal();

      alert(
        "✔ Preventive rule disabled"
      );

    } catch (err) {

      console.error(
        "DELETE RULE ERROR:",
        err
      );

      alert(err.message);
    }

  });

// =====================
// PREVENTIVE UI HELPERS
// =====================

function calculateAffectedAssetsForRule(rule) {
  if (!Array.isArray(state.tasksData)) return 0;

  const assets = new Set();

  state.tasksData.forEach(t => {
    if (
      t.machine_name === rule.model &&
      t.is_planned === true &&
      t.frequency_hours &&
      t.status === "Planned" &&
      t.section === rule.section &&
      t.unit === rule.unit &&
      t.task === rule.task &&
      t.type === rule.type
    ) {
      assets.add(t.asset_id);
    }
  });

  return assets.size;
}

function updatePreventiveAffectedInfo(rule) {
  console.log("updatePreventiveAffectedInfo called with:", rule);

  const box = document.getElementById("ep-affected-info");
  const label = document.getElementById("ep-affected-count");
  const muted = box?.querySelector(".muted");

  if (!box || !label || !Array.isArray(state.tasksData)) return;

  const model =
    rule.model ||
    document.getElementById("libraryModelSelect")?.value;

  if (!model) {
    box.style.display = "none";
    return;
  }

  const affectedAssetIds = new Set();

  state.tasksData.forEach(t => {
    if (
      t.is_planned === true &&
      Number(t.frequency_hours) === Number(rule.frequency_hours) &&
      t.section === rule.section &&
      t.machine_name === model
    ) {
      affectedAssetIds.add(t.asset_id);
    }
  });

  const count = affectedAssetIds.size;

  console.log("Affected assets count =", count);

  box.style.display = "block";
  label.textContent = count;

  if (muted) {
    muted.textContent =
      count > 0
        ? "Changes will affect future work orders only."
        : "This preventive rule is not yet applied to any assets.";
  }
}

// =====================
// CONFIRMATION FLOW
// =====================

function openPreventiveConfirm() {
  const overlay = document.getElementById("confirmPreventiveApplyOverlay");
  const label = document.getElementById("cp-asset-count");

  if (label) {
    label.textContent = window.currentPreventiveAffectedCount || 0;
  }

  overlay.style.display = "flex";
}

function closePreventiveConfirm() {
  document.getElementById("confirmPreventiveApplyOverlay").style.display = "none";
}

async function applyPreventiveRule(rule) {

  if (!rule) {
    alert("No preventive rule provided");
    return;
  }


  /* =====================
     SAFE MODEL RESOLUTION
  ===================== */

  const resolvedModel =
    rule.model ||
    document.getElementById(
      "libraryModelSelect"
    )?.value ||
    window.currentEditPreventive?.model ||
    null;

    const payload = {

      model:
        resolvedModel,

      section:
        rule.section,

      task:
        rule.task,

      frequency_hours:
        rule.frequency_hours,

      first_due:
        rule.first_due || null,

      unit:
        rule.unit || null,

      duration_min:
        rule.duration_min || null,

      type:
        rule.type || null,

      impact:
        rule.impact || "normal",

      notes:
        rule.notes || null

    };


  /* =====================
     FRONTEND VALIDATION
  ===================== */

  if (
    !payload.model ||
    !payload.section ||
    !payload.task ||
    !payload.frequency_hours
  ) {

    console.error(
      "INVALID PAYLOAD:",
      payload
    );

    alert(
      "Missing required fields"
    );

    return;
  }


  /* =====================
     APPLY RULE
  ===================== */

  const res =
    await fetch(
      `${API}/preventives/apply-rule`,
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
     READ RESPONSE
  ===================== */

  const result =
    await res
      .json()
      .catch(
        () => ({})
      );


  if (!res.ok) {

    throw new Error(
      result?.error ||
      "Failed to apply preventive"
    );

  }


  /* =====================
     EXISTING REFRESH LOGIC
  ===================== */

  await loadTasks();

  generateLibraryFromTasks();


  /* =====================================================
     RETURN AFFECTED TASK IDS

     This does NOT change Apply-to-All behavior.

     The caller may use these IDs to link
     one shared Preventive attachment
     to all affected Tasks.
  ===================================================== */

  return Array.isArray(
    result?.task_ids
  )
    ? result.task_ids
    : [];

}

/* =========================================================
   TASK VIEW — LOAD PREVENTIVE SHARED ATTACHMENTS

   Appends Preventive attachments AFTER the existing
   generic Task attachments.

   Does NOT clear the existing attachment list.
========================================================= */

async function loadPreventiveTaskAttachments(
  taskId
) {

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


  try {

    /* =====================
       LOAD PREVENTIVE FILES
    ===================== */

    const response =
      await fetch(
        `${API}/preventive-attachments/task/${taskId}`
      );


    const data =
      await response
        .json()
        .catch(
          () => ({})
        );


    if (!response.ok) {

      throw new Error(
        data?.error ||
        "Failed to load Preventive attachments"
      );

    }


    const attachments =
      Array.isArray(
        data.attachments
      )
        ? data.attachments
        : [];


    /* =====================
       NO PREVENTIVE FILES
    ===================== */

    if (
      attachments.length === 0
    ) {

      return;

    }


    /* =====================
       CALCULATE COMBINED USAGE
    ===================== */

    const preventiveBytes =
      attachments.reduce(
        (
          total,
          attachment
        ) =>
          total +
          Number(
            attachment.file_size || 0
          ),
        0
      );


    const genericCount =
      Number(
        list.dataset
          .genericAttachmentCount ||
        0
      );


    const genericBytes =
      Number(
        list.dataset
          .genericAttachmentBytes ||
        0
      );


    const combinedCount =
      genericCount +
      attachments.length;


    const combinedBytes =
      genericBytes +
      preventiveBytes;


    usage.textContent =
      `${combinedCount} file${
        combinedCount === 1
          ? ""
          : "s"
      } · ${formatAttachmentSize(
        combinedBytes
      )}`;


    /* =====================================================
       OPTIONAL VISUAL SEPARATOR

       Only shown when generic attachments already exist.
    ===================================================== */

    if (
      genericCount > 0
    ) {

      const separator =
        document.createElement(
          "div"
        );


      separator.className =
        "task-attachment-view-separator";


      separator.textContent =
        "Preventive attachments";


      list.appendChild(
        separator
      );

    }


    /* =====================
       RENDER ATTACHMENTS
    ===================== */

    for (
      const attachment of attachments
    ) {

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


      /* =====================
         IMAGE THUMBNAIL
      ===================== */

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
              `${API}/preventive-attachments/${attachment.id}/open`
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
              "Preventive attachment";


            img.className =
              "task-attachment-thumbnail";


            img.addEventListener(
              "click",
              () => {

                openPreventiveAttachment(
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
            "PREVENTIVE ATTACHMENT PREVIEW ERROR:",
            err
          );

        }

      }


      /* =====================
         PDF BADGE
      ===================== */

      else if (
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
        "Preventive attachment";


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

          openPreventiveAttachment(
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


    /* =====================
       SHOW ATTACHMENT SECTION
    ===================== */

    section.style.display =
      "block";


  } catch (err) {

    console.error(
      "LOAD PREVENTIVE TASK ATTACHMENTS ERROR:",
      err
    );

  }

}

/* =========================================================
   OPEN PREVENTIVE SHARED ATTACHMENT
========================================================= */

async function openPreventiveAttachment(
  attachmentId
) {

  try {

    const response =
      await fetch(
        `${API}/preventive-attachments/${attachmentId}/open`
      );


    const data =
      await response
        .json()
        .catch(
          () => ({})
        );


    if (!response.ok) {

      throw new Error(
        data?.error ||
        "Failed to open Preventive attachment"
      );

    }


    if (!data?.url) {

      throw new Error(
        "Attachment URL not available"
      );

    }


    /* Open signed R2 URL in a new tab */
    window.open(
      data.url,
      "_blank",
      "noopener,noreferrer"
    );


  } catch (err) {

    console.error(
      "OPEN PREVENTIVE ATTACHMENT ERROR:",
      err
    );


    alert(
      err.message
    );

  }

}

/* =========================================================
   EDIT PREVENTIVE ATTACHMENT STATE
========================================================= */

let editPreventiveAttachmentFiles =
  [];


/* Attachments marked for deletion during this Edit session */
let editPreventiveAttachmentsToDelete =
  new Set();

/* =========================================================
   GET TASK IDS FOR CURRENT PREVENTIVE RULE

   PREVENTIVE RULE IDENTITY:
   - model
   - section
   - unit
   - task description
   - frequency_hours

   Returns only active Preventive Tasks that belong
   to the exact same Preventive rule across assets
   of the same model.

   Used for shared Preventive attachment loading.
========================================================= */

function getPreventiveRuleTaskIds(
  rule
) {

  if (!rule) {
    return [];
  }


  const ruleUnit =
    rule.unit && rule.unit !== "-"
      ? String(rule.unit).trim()
      : "";


  const ruleFrequency =
    Number(
      rule.frequency_hours || 0
    );


  return state.tasksData
    .filter(
      task => {

        const taskUnit =
          task.unit
            ? String(task.unit).trim()
            : "";


        return (
          task.breakdown_id == null &&

          task.scheduled_maintenance_id == null &&

          Number(
            task.frequency_hours || 0
          ) === ruleFrequency &&

          task.is_planned === true &&

          (
            task.status === "Planned" ||
            task.status === "Overdue"
          ) &&

          task.machine_name ===
            rule.model &&

          (task.section || "") ===
            (rule.section || "") &&

          taskUnit ===
            ruleUnit &&

          task.task ===
            rule.task
        );

      }
    )
    .map(
      task =>
        Number(task.id)
    )
    .filter(
      id =>
        Number.isInteger(id) &&
        id > 0
    );

}

/* =========================================================
   RESET EDIT PREVENTIVE ATTACHMENTS
========================================================= */

function resetEditPreventiveAttachments() {

  editPreventiveAttachmentFiles =
    [];


  editPreventiveAttachmentsToDelete =
    new Set();


  const input =
    document.getElementById(
      "ep-attachments"
    );


  if (input) {
    input.value = "";
  }


  const existing =
    document.getElementById(
      "ep-existing-attachments"
    );


  if (existing) {
    existing.innerHTML = "";
  }


  renderEditPreventiveNewAttachments();

}

/* =========================================================
   RENDER NEW EDIT PREVENTIVE ATTACHMENTS
========================================================= */

function renderEditPreventiveNewAttachments() {

  const summary =
    document.getElementById(
      "ep-attachments-summary"
    );


  const list =
    document.getElementById(
      "ep-attachments-list"
    );


  if (
    !summary ||
    !list
  ) {
    return;
  }


  list.innerHTML =
    "";


  if (
    editPreventiveAttachmentFiles.length ===
    0
  ) {

    summary.textContent =
      "No new files selected";

    return;

  }


  /* =====================
     TOTAL SIZE
  ===================== */

  const totalBytes =
    editPreventiveAttachmentFiles.reduce(
      (
        total,
        file
      ) =>
        total +
        Number(file.size || 0),
      0
    );


  summary.textContent =
    `${editPreventiveAttachmentFiles.length} file${
      editPreventiveAttachmentFiles.length === 1
        ? ""
        : "s"
    } · ${formatAttachmentSize(
      totalBytes
    )}`;


  /* =====================
     PREVIEW FILES
  ===================== */

  editPreventiveAttachmentFiles.forEach(
    (
      file,
      index
    ) => {

      const item =
        document.createElement(
          "div"
        );


      item.className =
        "task-attachment-chip";


      const preview =
        document.createElement(
          "div"
        );


      preview.className =
        "task-attachment-chip-preview";


      /* =====================
         IMAGE
      ===================== */

      if (
        String(
          file.type || ""
        ).startsWith(
          "image/"
        )
      ) {

        const img =
          document.createElement(
            "img"
          );


        const objectUrl =
          URL.createObjectURL(
            file
          );


        img.src =
          objectUrl;


        img.alt =
          file.name;


        img.className =
          "task-attachment-chip-thumb";


        img.addEventListener(
          "load",
          () => {

            URL.revokeObjectURL(
              objectUrl
            );

          },
          {
            once:
              true
          }
        );


        preview.appendChild(
          img
        );

      }


      /* =====================
         PDF
      ===================== */

      else if (
        file.type ===
        "application/pdf"
      ) {

        const pdf =
          document.createElement(
            "span"
          );


        pdf.className =
          "task-attachment-chip-pdf";


        pdf.textContent =
          "PDF";


        preview.appendChild(
          pdf
        );

      }


      /* =====================
         INFO
      ===================== */

      const info =
        document.createElement(
          "div"
        );


      info.className =
        "task-attachment-chip-info";


      const name =
        document.createElement(
          "div"
        );


      name.className =
        "task-attachment-chip-name";


      name.textContent =
        file.name;


      const size =
        document.createElement(
          "div"
        );


      size.className =
        "task-attachment-chip-size";


      size.textContent =
        formatAttachmentSize(
          file.size
        );


      info.appendChild(
        name
      );


      info.appendChild(
        size
      );


      /* =====================
         REMOVE NEW FILE
      ===================== */

      const removeBtn =
        document.createElement(
          "button"
        );


      removeBtn.type =
        "button";


      removeBtn.className =
        "task-attachment-remove-btn";


      removeBtn.textContent =
        "×";


      removeBtn.title =
        "Remove new attachment";


      removeBtn.addEventListener(
        "click",
        () => {

          editPreventiveAttachmentFiles.splice(
            index,
            1
          );


          renderEditPreventiveNewAttachments();

        }
      );


      item.appendChild(
        preview
      );


      item.appendChild(
        info
      );


      item.appendChild(
        removeBtn
      );


      list.appendChild(
        item
      );

    }
  );

}

/* =========================================================
   EDIT PREVENTIVE FILE PICKER
========================================================= */

document
  .getElementById(
    "ep-attachments-btn"
  )
  ?.addEventListener(
    "click",
    () => {

      document
        .getElementById(
          "ep-attachments"
        )
        ?.click();

    }
  );


document
  .getElementById(
    "ep-attachments"
  )
  ?.addEventListener(
    "change",
    event => {

      const input =
        event.target;


      const selected =
        Array.from(
          input.files || []
        );


      const allowedTypes =
        new Set([
          "image/jpeg",
          "image/png",
          "image/webp",
          "application/pdf"
        ]);


      selected.forEach(
        file => {

          /* =====================
             FILE TYPE
          ===================== */

          if (
            !allowedTypes.has(
              file.type
            )
          ) {

            alert(
              `File not allowed:\n${file.name}`
            );

            return;

          }


          /* =====================
             DUPLICATE SELECTION
          ===================== */

          const duplicate =
            editPreventiveAttachmentFiles.some(
              existing =>
                existing.name ===
                  file.name &&
                existing.size ===
                  file.size &&
                existing.lastModified ===
                  file.lastModified
            );


          if (duplicate) {
            return;
          }


          /* =====================
             MAX FILE COUNT
          ===================== */

          if (
            editPreventiveAttachmentFiles.length >=
            PREVENTIVE_ATTACHMENT_MAX_FILES
          ) {

            alert(
              `Maximum ${PREVENTIVE_ATTACHMENT_MAX_FILES} new attachments allowed.`
            );

            return;

          }


          /* =====================
             TOTAL SIZE
          ===================== */

          const existingBytes =
            editPreventiveAttachmentFiles.reduce(
              (
                total,
                existing
              ) =>
                total +
                Number(
                  existing.size || 0
                ),
              0
            );


          if (
            existingBytes +
              file.size >
            PREVENTIVE_ATTACHMENT_MAX_TOTAL_BYTES
          ) {

            alert(
              `Maximum total size is ${formatAttachmentSize(
                PREVENTIVE_ATTACHMENT_MAX_TOTAL_BYTES
              )}.`
            );

            return;

          }


          editPreventiveAttachmentFiles.push(
            file
          );

        }
      );


      input.value =
        "";


      renderEditPreventiveNewAttachments();

    }
  );

  /* =========================================================
   LOAD EXISTING PREVENTIVE ATTACHMENTS FOR EDIT

   Shared attachments are identical across the rule's
   affected Task IDs, therefore one valid Task ID
   is sufficient for loading the current attachment set.
========================================================= */

async function loadEditPreventiveAttachments(
  rule
) {

  const container =
    document.getElementById(
      "ep-existing-attachments"
    );


  if (!container) {
    return;
  }


  container.innerHTML =
    "Loading attachments...";


  const taskIds =
    getPreventiveRuleTaskIds(
      rule
    );


  if (
    taskIds.length === 0
  ) {

    container.innerHTML =
      `<div class="muted">No existing attachments</div>`;

    return;

  }


  try {

    const response =
      await fetch(
        `${API}/preventive-attachments/task/${taskIds[0]}`
      );


    const data =
      await response
        .json()
        .catch(
          () => ({})
        );


    if (!response.ok) {

      throw new Error(
        data?.error ||
        "Failed to load Preventive attachments"
      );

    }


    const attachments =
      Array.isArray(
        data.attachments
      )
        ? data.attachments
        : [];


    if (
      attachments.length === 0
    ) {

      container.innerHTML =
        `<div class="muted">No existing attachments</div>`;

      return;

    }


    container.innerHTML =
      "";


    /* =====================
       EXISTING FILES
    ===================== */

    for (
      const attachment of attachments
    ) {

      const item =
        document.createElement(
          "div"
        );


      item.className =
        "task-attachment-view-item";


      const preview =
        document.createElement(
          "div"
        );


      preview.className =
        "task-attachment-preview";


      /* =====================
         IMAGE PREVIEW
      ===================== */

      if (
        String(
          attachment.mime_type || ""
        ).startsWith(
          "image/"
        )
      ) {

        try {

          const openResponse =
            await fetch(
              `${API}/preventive-attachments/${attachment.id}/open`
            );


          const openData =
            await openResponse
              .json()
              .catch(
                () => ({})
              );


          if (
            openResponse.ok &&
            openData?.url
          ) {

            const img =
              document.createElement(
                "img"
              );


            img.src =
              openData.url;


            img.className =
              "task-attachment-thumbnail";


            img.alt =
              attachment.file_name;


            preview.appendChild(
              img
            );

          }

        } catch (err) {

          console.error(
            "EDIT PREVENTIVE PREVIEW ERROR:",
            err
          );

        }

      }


      /* =====================
         PDF BADGE
      ===================== */

      else if (
        attachment.mime_type ===
        "application/pdf"
      ) {

        const pdf =
          document.createElement(
            "div"
          );


        pdf.className =
          "task-attachment-pdf-badge";


        pdf.textContent =
          "PDF";


        preview.appendChild(
          pdf
        );

      }


      /* =====================
         FILE INFO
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
        attachment.file_name;


      const meta =
        document.createElement(
          "div"
        );


      meta.className =
        "task-attachment-view-meta";


      meta.textContent =
        formatAttachmentSize(
          attachment.file_size
        );


      main.appendChild(
        name
      );


      main.appendChild(
        meta
      );


      /* =====================
         REMOVE EXISTING FILE

         Marks for deletion only.
         Actual deletion happens on Save.
      ===================== */

      const removeBtn =
        document.createElement(
          "button"
        );


      removeBtn.type =
        "button";


      removeBtn.className =
        "task-attachment-remove-btn";


      removeBtn.textContent =
        "×";


      removeBtn.title =
        "Remove attachment";


      removeBtn.addEventListener(
        "click",
        () => {

          editPreventiveAttachmentsToDelete.add(
            Number(
              attachment.id
            )
          );


          item.style.display =
            "none";

        }
      );


      item.appendChild(
        preview
      );


      item.appendChild(
        main
      );


      item.appendChild(
        removeBtn
      );


      container.appendChild(
        item
      );

    }


  } catch (err) {

    console.error(
      "LOAD EDIT PREVENTIVE ATTACHMENTS ERROR:",
      err
    );


    container.innerHTML =
      `<div class="history-attachments-error">
        Could not load attachments
      </div>`;

  }

}

/* =====================
   UNIT DROPDOWN POPULATION
   - Populates the unit dropdown based on the selected model's existing units
   - Also includes options for "All units" and "New unit"
===================== */

function populateSectionDropdown(model) {
  const select = document.getElementById("pm-section");
  if (!select) return;

  // reset
  select.innerHTML = "";

  
  // ALL SECTIONS (DEFAULT)
  
  const optAll = document.createElement("option");
  optAll.value = "";
  optAll.textContent = "All sections";
  select.appendChild(optAll);

  if (!model || !Array.isArray(state.assetsData)) return;

  
  // COLLECT UNIQUE SECTIONS
  
  const sections = Array.from(
    new Set(
      state.assetsData
        .filter(a => a.model === model)
        .map(a => (a.section || "").trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  
  // EXISTING SECTIONS
  
  sections.forEach(sec => {
    const opt = document.createElement("option");
    opt.value = sec;
    opt.textContent = sec;
    select.appendChild(opt);
  });

  
  // SEPARATOR
  
  if (sections.length > 0) {
    const sep = document.createElement("option");
    sep.disabled = true;
    sep.textContent = "──────────";
    select.appendChild(sep);
  }

  // =====================
  // NEW SECTION OPTION
  // =====================
  const optNew = document.createElement("option");
  optNew.value = "__new__";
  optNew.textContent = "➕ New section…";
  select.appendChild(optNew);
}
/* =====================
   POPULATE UNIT DROPDOWN BASED ON SELECTED MODEL
===================== */

function populateUnitDropdown(model) {
  const select = document.getElementById("pm-unit");
  if (!select) return;

  // reset
  select.innerHTML = "";

  // =====================
  // ALL UNITS (DEFAULT)
  // =====================
  const optAll = document.createElement("option");
  optAll.value = "";
  optAll.textContent = "All units";
  select.appendChild(optAll);

  if (!model || !Array.isArray(assetsData)) return;

  // =====================
  // COLLECT UNIQUE UNITS
  // =====================
  const units = Array.from(
    new Set(
      state.assetsData
        .filter(a => a.model === model)
        .map(a => (a.unit || "").trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  // =====================
  // EXISTING UNITS
  // =====================
  units.forEach(unit => {
    const opt = document.createElement("option");
    opt.value = unit;
    opt.textContent = unit;
    select.appendChild(opt);
  });

  // =====================
  // SEPARATOR
  // =====================
  if (units.length > 0) {
    const sep = document.createElement("option");
    sep.disabled = true;
    sep.textContent = "──────────";
    select.appendChild(sep);
  }

  // =====================
  // NEW UNIT OPTION
  // =====================
  const optNew = document.createElement("option");
  optNew.value = "__new__";
  optNew.textContent = "➕ New unit…";
  select.appendChild(optNew);
}

function populateContextDropdown({
  model,
  field,          // "section" | "unit"
  selectId,
  allLabel,
  newLabel
}) {
  const select = document.getElementById(selectId);
  if (!select) return;

  select.innerHTML = "";

  // =====================
  // ALL (wildcard)
  // =====================
  const optAll = document.createElement("option");
  optAll.value = "";
  optAll.textContent = allLabel;
  select.appendChild(optAll);

  if (!model || !Array.isArray(state.tasksData)) return;

  // =====================
  // COLLECT FROM TASKS
  // =====================
  const values = Array.from(
    new Set(
      state.tasksData
        .filter(t =>
          t.machine_name === model &&
          t.is_planned === true &&
          t[field]
        )
        .map(t => t[field].trim())
    )
  ).sort((a, b) => a.localeCompare(b));

  values.forEach(val => {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val;
    select.appendChild(opt);
  });

  if (values.length > 0) {
    const sep = document.createElement("option");
    sep.disabled = true;
    sep.textContent = "──────────";
    select.appendChild(sep);
  }

  const optNew = document.createElement("option");
  optNew.value = "__new__";
  optNew.textContent = newLabel;
  select.appendChild(optNew);
}

document.getElementById("pm-section")?.addEventListener("change", e => {
  const section = e.target.value;
  const model = document.getElementById("pm-machine")?.value;

  const unitSelect = document.getElementById("pm-unit");
  if (!unitSelect) return;

  unitSelect.innerHTML = "";

  const optAll = document.createElement("option");
  optAll.value = "";
  optAll.textContent = "All units";
  unitSelect.appendChild(optAll);

  if (!section || !model || !Array.isArray(state.tasksData)) {
    addNewUnitOption(unitSelect);
    return;
  }

  const values = Array.from(
    new Set(
      state.tasksData
        .filter(t =>
          t.machine_name === model &&
          t.section === section
        )
        .map(t => (t.unit || "").toString().trim())
        .filter(v => v !== "")
    )
  ).sort((a, b) => a.localeCompare(b, "el"));

  values.forEach(val => {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val;
    unitSelect.appendChild(opt);
  });

  if (values.length > 0) {
    const sep = document.createElement("option");
    sep.disabled = true;
    sep.textContent = "──────────";
    unitSelect.appendChild(sep);
  }

  addNewUnitOption(unitSelect);

  console.log("Units for section:", values);
});

function addNewUnitOption(select) {
  const optNew = document.createElement("option");
  optNew.value = "__new__";
  optNew.textContent = "➕ New unit…";
  select.appendChild(optNew);
}

function handleContextCustomInput({
  selectId,
  inputId
}) {
  const select = document.getElementById(selectId);
  const input = document.getElementById(inputId);

  if (!select || !input) return;

  select.addEventListener("change", () => {
    if (select.value === "__new__") {
      input.style.display = "block";
      input.value = "";
      input.focus();
    } else {
      input.style.display = "none";
      input.value = "";
    }
  });
}

/* =====================
   PRINT PREVENTIVE PLAN (LIBRARY / MODEL)
===================== */
async function printPreventivePlan() {
  const model = document.getElementById("libraryModelSelect")?.value;
  if (!model) { alert("Select a model first"); return; }
  await printModelPreventivePlan(model);
}
/* =====================
   BUILD PREVENTIVE PLAN REPORT
   - Aggregates rules for a model and calculates metrics
===================== */

function buildModelPreventivePlanReport(model, rules) {
  let executionsPerYear = 0;
  let workloadHoursPerYear = 0;

  const enriched = rules.map(r => {
    const perYear = 8760 / Number(r.frequency_hours);
    const workload = perYear * ((Number(r.duration_min) || 0) / 60);

    executionsPerYear += perYear;
    workloadHoursPerYear += workload;

    return {
      task: r.task,
      section: r.section,
      unit: r.unit,
      frequency_hours: r.frequency_hours,
      duration_min: r.duration_min
    };
  });

  return {
    model,
    rules: enriched,
    metrics: {
      totalRules: enriched.length,
      executionsPerYear: Math.round(executionsPerYear),
      workloadHoursPerYear: Math.round(workloadHoursPerYear)
    }
  };
}
console.log("📌 printPreventiveLibrary.js loaded");

const printBtn = document.getElementById("printLibraryBtn");
console.log("🖨 printLibraryBtn =", printBtn);

if (printBtn) {
  printBtn.addEventListener("click", printPreventivePlan);
  console.log("✅ Print button handler attached");
} else {
  console.error("❌ printLibraryBtn NOT FOUND in DOM");
}

// Search affects the displayed standalone rules; Print retains the full maintenance plan.
// Package loading owns the hidden attribute. Only switch the presentation.
(() => {
  const library = document.getElementById("tab-library");
  const plan = document.getElementById("preventivePackagePlan");
  if (!library || !plan) return;
  const [tasks, packages] = library.querySelectorAll(".library-views button");
  function showPackages(active) {
    library.classList.toggle("show-packages", active);
    packages.setAttribute("aria-pressed", String(active));
    tasks.setAttribute("aria-pressed", String(!active));
  }
  tasks.onclick = () => showPackages(false);
  packages.onclick = () => showPackages(true);
  function syncPlan() {
    packages.disabled = plan.hidden;
    if (plan.hidden) showPackages(false);
  }
  new MutationObserver(syncPlan).observe(plan, { attributeFilter: ["hidden"] });
  syncPlan();
  window.syncLibraryAppearance = () => {
    showPackages(false);
    filterLibraryTasks();
  };
})();

function isModernLibrary() {
  return document.body.dataset.workspaceTheme === "modern";
}

function filterLibraryTasks() {
  const container = document.getElementById("libraryContent");
  if (!container) return;
  const modern = isModernLibrary();
  const normalize = value => modern
    ? value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("el").replace(/ς/g, "σ")
    : value.toLocaleLowerCase();
  const query = normalize((document.getElementById("libraryTaskSearch")?.value || "").trim());
  const groups = container.querySelectorAll(".library-group-row");
  let visible = 0;
  let total = 0;
  for (const group of groups) {
    let row = group.nextElementSibling;
    let matched = 0;
    while (row && !row.classList.contains("library-group-row")) {
      total++;
      const text = [...row.cells].slice(0, 4).map(cell => cell.textContent).join(" ");
      const hours = modern ? row.querySelector(".library-frequency")?.dataset.hours || "" : "";
      const match = !query || normalize(text + hours).includes(query);
      row.hidden = !match;
      if (query) row.style.display = match ? "" : "none";
      else row.style.display = group.classList.contains("collapsed") ? "none" : "";
      matched += Number(match);
      row = row.nextElementSibling;
    }
    group.hidden = matched === 0;
    visible += matched;
  }
  let empty = container.querySelector(".library-search-empty");
  if (!empty) { empty = document.createElement("p"); empty.className = "library-search-empty"; empty.setAttribute("role", "status"); container.appendChild(empty); }
  empty.textContent = query && groups.length && !visible ? "No matching preventive tasks." : "";
  empty.hidden = !empty.textContent;
  document.getElementById("libraryResults").textContent = total
    ? `Showing ${visible} of ${total} tasks · ${document.getElementById("libraryModelSelect").value}` : "";
}
document.getElementById("libraryTaskSearch")?.addEventListener("input", filterLibraryTasks);
