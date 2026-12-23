/* =====================================================
   DAILY MAINTENANCE BRIEF
===================================================== */


/* =====================
   OPEN / CLOSE
===================== */

let briefRequest = 0;
async function openDailyBrief() {
  const request = ++briefRequest;
  const user = workspaceRefresh.session();
  const current = () => request === briefRequest && user && workspaceRefresh.session() === user;

  const overlay =
    document.getElementById("dailyBriefOverlay");

  const dateEl =
    document.getElementById("dailyBriefDate");

  if (dateEl) {
    dateEl.textContent =
      new Date().toLocaleDateString(
        "el-GR",
        {
          weekday: "long",
          day: "2-digit",
          month: "long",
          year: "numeric"
        }
      );
  }

  // =====================
  // BUILD CURRENT BRIEF DATA
  // =====================
  
  if (overlay) overlay.style.display = "flex";
  await workspaceRefresh.snapshot(["assets", "tasks", "executions"], undefined, current)
    .catch(error => console.warn("Using cached brief data", error));
  if (!current()) return;
  const breakdowns = workspaceRefresh.readArray("/breakdowns");
  buildDailyBriefFocus();
  buildDailyBriefSafetyQuality();
  buildDailyBriefCritical();
  buildDailyBriefUpcoming();
  buildDailyBriefReliability(breakdowns, current);
  buildDailyBriefPulse(breakdowns, current);
  

  // =====================
  // COLLAPSIBLE SECTIONS
  // =====================

  resetDailyBriefSections();
  initDailyBriefCollapsibleSections();
  const content = document.getElementById("dailyBriefContent");
  if (content) content.scrollTop = 0;
}

function closeDailyBrief() {
  briefRequest++;

  const overlay =
    document.getElementById("dailyBriefOverlay");

  if (overlay) {
    overlay.style.display = "none";
  }
}
/* =====================================================
   DAILY BRIEF
   UPCOMING MAINTENANCE
===================================================== */

function buildDailyBriefUpcoming() {

  const content =
    document.getElementById("dailyBriefUpcomingContent");

  const countEl =
    document.getElementById("dailyBriefUpcomingCount");

  if (!content || !countEl) return;

  const tasks =
    Array.isArray(state.tasksData)
      ? state.tasksData
      : [];

  const assets =
    Array.isArray(state.assetsData)
      ? state.assetsData
      : [];

  // =====================
  // DATE RANGE
  // Today → next 7 days
  // =====================

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const until = new Date(today);
  until.setDate(until.getDate() + 7);
  until.setHours(23, 59, 59, 999);


  // =====================
  // IDLE ASSETS
  // =====================

  const idleAssetIds = new Set(
    assets
      .filter(a => a.idle_since)
      .map(a => String(a.id))
  );


  // =====================
  // UPCOMING TASKS
  // =====================

  const upcoming = tasks.filter(t => {

    if (!t.due_date) return false;

    // Completed tasks excluded
    if (t.status === "Done") return false;

    // Idle assets excluded
    if (
      idleAssetIds.has(
        String(t.asset_id)
      )
    ) {
      return false;
    }

    const due = new Date(t.due_date);

    if (Number.isNaN(due.getTime())) {
      return false;
    }

    return due >= today && due <= until;
  });


  // =====================
  // COUNT
  // =====================

  countEl.textContent = upcoming.length;


  // =====================
  // NOTHING UPCOMING
  // =====================

  if (upcoming.length === 0) {

    content.innerHTML = `
      <span class="daily-brief-good">
        ✓ No maintenance tasks due in the next 7 days.
      </span>
    `;

    return;
  }


  // =====================
  // UNIQUE ASSETS
  // =====================

  const affectedAssets =
    new Set(
      upcoming.map(t =>
        String(t.asset_id)
      )
    ).size;


  // =====================
  // TOTAL WORKLOAD
  // =====================

  const totalMinutes =
    upcoming.reduce((sum, t) => {

      const duration =
        Number(t.duration_min) || 0;

      return sum + duration;

    }, 0);


  // =====================
  // WORKLOAD BY LINE
  // =====================

  const workloadByLine = {};

  upcoming.forEach(t => {

    const line =
      t.line_code ||
      t.line ||
      "—";

    if (!workloadByLine[line]) {
      workloadByLine[line] = 0;
    }

    workloadByLine[line] +=
      Number(t.duration_min) || 0;
  });


  // =====================
  // HIGHEST WORKLOAD LINE
  // =====================

  const lineEntries =
    Object.entries(workloadByLine);

  let highestLine = null;
  let highestMinutes = 0;

  lineEntries.forEach(([line, minutes]) => {

    if (minutes > highestMinutes) {
      highestLine = line;
      highestMinutes = minutes;
    }

  });

 
  // =====================
  // BUILD CONTENT
  // =====================

  let html = `
    <div class="daily-brief-main-message">

      <strong>${upcoming.length}</strong>
      maintenance task${upcoming.length !== 1 ? "s" : ""}
      due in the next 7 days

      across

      <strong>${affectedAssets}</strong>
      asset${affectedAssets !== 1 ? "s" : ""}.

    </div>

    <div class="daily-brief-metrics">

      <span>
        ⏱ Estimated workload:
        <strong>${formatDurationMinutes(totalMinutes)}</strong>
      </span>
  `;


  if (highestLine && highestMinutes > 0) {

    html += `
      <span>
        Highest workload:
        <strong>
          ${highestLine}
          ·
          ${formatDurationMinutes(highestMinutes)}
        </strong>
      </span>
    `;
  }


  html += `
    </div>
  `;

  content.innerHTML = html;
}
/* =====================================================
   DAILY BRIEF
   CRITICAL ATTENTION
===================================================== */

function buildDailyBriefCritical() {

  const content =
    document.getElementById("dailyBriefCriticalContent");

  const countEl =
    document.getElementById("dailyBriefCriticalCount");

  if (!content || !countEl) return;

  const tasks =
    Array.isArray(state.tasksData)
      ? state.tasksData
      : [];

  const assets =
    Array.isArray(state.assetsData)
      ? state.assetsData
      : [];


  // =====================
  // TODAY
  // =====================

  const today = new Date();
  today.setHours(0, 0, 0, 0);


  // =====================
  // IDLE ASSETS
  // =====================

  const idleAssetIds = new Set(
    assets
      .filter(a => a.idle_since)
      .map(a => String(a.id))
  );


  // =====================
  // CRITICAL RULE
  // Overdue >= 7 days
  // =====================

  const criticalTasks = tasks
    .map(t => {

      if (!t.due_date) return null;

      if (t.status === "Done") return null;

      // Ignore idle assets
      if (
        idleAssetIds.has(
          String(t.asset_id)
        )
      ) {
        return null;
      }

      const due = new Date(t.due_date);

      if (Number.isNaN(due.getTime())) {
        return null;
      }

      due.setHours(0, 0, 0, 0);

      // Not overdue
      if (due >= today) {
        return null;
      }

      const overdueDays =
        Math.floor(
          (today - due) /
          (24 * 60 * 60 * 1000)
        );

      // Critical threshold
      if (overdueDays < 7) {
        return null;
      }

      return {
        ...t,
        overdueDays
      };

    })
    .filter(Boolean);


  // =====================
  // COUNT
  // =====================

  countEl.textContent =
    criticalTasks.length;


  // =====================
  // NO CRITICAL ITEMS
  // =====================

  if (criticalTasks.length === 0) {

    content.innerHTML = `
      <span class="daily-brief-good">
        ✓ No critical overdue maintenance items.
      </span>
    `;

    return;
  }


  // =====================
  // SORT
  // Worst overdue first
  // =====================

  criticalTasks.sort(
    (a, b) =>
      b.overdueDays - a.overdueDays
  );


  // =====================
  // AFFECTED ASSETS
  // =====================

  const affectedAssets =
    new Set(
      criticalTasks.map(t =>
        String(t.asset_id)
      )
    ).size;


  // =====================
  // AFFECTED LINES
  // =====================

  const affectedLines =
    new Set(
      criticalTasks
        .map(t =>
          t.line_code ||
          t.line ||
          null
        )
        .filter(Boolean)
    ).size;


  // =====================
  // OLDEST OVERDUE
  // =====================

  const worstTask =
    criticalTasks[0];


  // =====================
  // TOP ITEMS
  // Maximum 3
  // =====================

  const topItems =
    criticalTasks.slice(0, 3);


  let itemsHtml = "";

  topItems.forEach(t => {

    const line =
      t.line_code ||
      t.line ||
      "—";

    const machine =
      t.machine_name ||
      t.machine ||
      "Asset";

    itemsHtml += `      

        <button
          type="button"
          class="daily-brief-focus-asset-link"
          onclick="openAssetViewBySerial('${t.serial_number || ""}')"
          title="Open Asset View"
        >
          ${line} · ${machine}

          ${
            t.section
              ? `
                <span class="daily-brief-item-location">
                  ${t.section}
                </span>
              `
              : ""
          }
        </button>

        <div class="daily-brief-item-text">
          ${t.task || "Maintenance task"}
        </div>

      
    `;
  });


  // =====================
  // BUILD CONTENT
  // =====================

  content.innerHTML = `

    <div class="daily-brief-main-message">

      <strong>${criticalTasks.length}</strong>
      critical overdue
      maintenance task${criticalTasks.length !== 1 ? "s" : ""}

      across

      <strong>${affectedAssets}</strong>
      asset${affectedAssets !== 1 ? "s" : ""}

      ${
        affectedLines
          ? `on <strong>${affectedLines}</strong> line${affectedLines !== 1 ? "s" : ""}.`
          : "."
      }

    </div>


    <div class="daily-brief-critical-list">
      ${itemsHtml}
    </div>


    ${
      criticalTasks.length > 3
        ? `
          <div class="daily-brief-more">
            + ${criticalTasks.length - 3}
            more critical item${criticalTasks.length - 3 !== 1 ? "s" : ""}
          </div>
        `
        : ""
    }


    <div class="daily-brief-critical-summary">
      Oldest overdue:
      <strong>
        ${worstTask.overdueDays} days
      </strong>
    </div>

  `;
}
/* =====================================================
   DAILY BRIEF
   RELIABILITY WATCH
===================================================== */

async function buildDailyBriefReliability(source, current) {

  const content =
    document.getElementById("dailyBriefReliabilityContent");

  const countEl =
    document.getElementById("dailyBriefReliabilityCount");

  if (!content || !countEl) return;


  // =====================
  // LOADING
  // =====================

  content.innerHTML = `
    <span class="daily-brief-muted">
      Checking recent breakdown activity...
    </span>
  `;

  countEl.textContent = "—";


  try {

    // =====================
    // LOAD REAL BREAKDOWN INCIDENTS
    // =====================

    const data = await source;
    if (!current()) return;

    const allBreakdowns =
      Array.isArray(data)
        ? data
        : [];


    // =====================
    // LAST 30 DAYS
    // Based on incident started_at
    // =====================

    const now =
      new Date();

    const fromDate =
      new Date(now);

    fromDate.setDate(
      fromDate.getDate() - 30
    );

    fromDate.setHours(
      0, 0, 0, 0
    );


    const breakdowns =
      allBreakdowns.filter(b => {

        if (!b.started_at) {
          return false;
        }

        const startedAt =
          new Date(b.started_at);

        if (
          Number.isNaN(
            startedAt.getTime()
          )
        ) {
          return false;
        }

        return (
          startedAt >= fromDate &&
          startedAt <= now
        );

      });


    // =====================
    // GROUP BY ASSET
    //
    // IMPORTANT:
    // 1 Breakdown record = 1 incident
    // Restoration Tasks / Executions
    // are NOT counted here.
    // =====================

    const assetStats = {};


    breakdowns.forEach(b => {

      const assetId =
        b.asset_id;

      const machine =
        b.asset_model ||
        "Asset";

      const serial =
        b.asset_serial ||
        "";

      const line =
        b.line_name ||
        "—";

      const key =
        String(assetId);


      if (!assetStats[key]) {

        assetStats[key] = {
          assetId,
          machine,
          serial,
          line,

          breakdowns: 0,

          totalDownSeconds: 0,

          lastBreakdown: null
        };

      }


      const stat =
        assetStats[key];


      // One database Breakdown row
      // equals one Breakdown incident
      stat.breakdowns++;


      // Canonical DT Model v1 value
      stat.totalDownSeconds +=
        Number(
          b.effective_down_seconds
        ) || 0;


      const startedAt =
        new Date(b.started_at);


      if (
        !stat.lastBreakdown ||
        startedAt > stat.lastBreakdown
      ) {

        stat.lastBreakdown =
          startedAt;

      }

    });


    // =====================
    // RELIABILITY WATCH
    // >= 2 incidents / 30d
    //
    // Sort:
    // 1. Most Breakdown incidents
    // 2. Highest Effective DOWN time
    // =====================

    const watchAssets =
      Object.values(assetStats)
        .filter(stat =>
          stat.breakdowns >= 2
        )
        .sort((a, b) => {

          if (
            b.breakdowns !==
            a.breakdowns
          ) {

            return (
              b.breakdowns -
              a.breakdowns
            );

          }

          return (
            b.totalDownSeconds -
            a.totalDownSeconds
          );

        });


    // Count = affected assets
    countEl.textContent =
      watchAssets.length;


    // =====================
    // NO RELIABILITY ALERT
    // =====================

    if (
      watchAssets.length === 0
    ) {

      content.innerHTML = `
        <span class="daily-brief-good">
          ✓ No repeated breakdown pattern detected
          in the last 30 days.
        </span>
      `;

      return;

    }


    // =====================
    // TOTAL BREAKDOWNS
    // for watched assets
    // =====================

    const watchedBreakdowns =
      watchAssets.reduce(
        (sum, stat) =>
          sum + stat.breakdowns,
        0
      );


    // =====================
    // FORMAT DOWN TIME
    // =====================

    const formatDownSeconds =
      seconds => {

        const total =
          Math.max(
            0,
            Math.round(
              Number(seconds) || 0
            )
          );

        if (total <= 0) {
          return "0m";
        }

        const hours =
          Math.floor(
            total / 3600
          );

        const minutes =
          Math.floor(
            (total % 3600) / 60
          );

        if (
          hours > 0 &&
          minutes > 0
        ) {
          return `${hours}h ${minutes}m`;
        }

        if (hours > 0) {
          return `${hours}h`;
        }

        return `${minutes}m`;

      };


    // =====================
    // TOP 3 ASSETS
    // =====================

    const topAssets =
      watchAssets.slice(0, 3);

    let itemsHtml = "";


    topAssets.forEach(stat => {

      itemsHtml += `
        <div class="daily-brief-reliability-item">

          <button
            type="button"
            class="daily-brief-breakdown-count daily-brief-breakdown-link"
            onclick="openAssetBreakdowns('${stat.serial || ""}')"
            title="View ${stat.breakdowns} breakdowns for this asset"
          >
            ${stat.breakdowns}×
          </button>

          <div class="daily-brief-reliability-info">

            <button
              type="button"
              class="daily-brief-focus-asset-link"
              onclick="openAssetViewBySerial('${stat.serial || ""}')"
              title="Open Asset View"
            >
              ${stat.line} · ${stat.machine}
            </button>

            ${
              stat.serial
                ? `
                  <span class="daily-brief-reliability-sn">
                    SN: ${stat.serial}
                  </span>
                `
                : ""
            }

            <div class="daily-brief-item-text">
              Effective DOWN:
              ${formatDownSeconds(
                stat.totalDownSeconds
              )}
            </div>

          </div>

        </div>
      `;

    });


    // =====================
    // BUILD CONTENT
    // =====================

    content.innerHTML = `

      <div class="daily-brief-main-message">

        <strong>${watchAssets.length}</strong>
        asset${watchAssets.length !== 1 ? "s" : ""}
        showing repeated breakdown activity

        in the last 30 days

        (<strong>${watchedBreakdowns}</strong>
        breakdown${watchedBreakdowns !== 1 ? "s" : ""}).

      </div>


      <div class="daily-brief-reliability-list">
        ${itemsHtml}
      </div>


      ${
        watchAssets.length > 3
          ? `
            <div class="daily-brief-more">
              + ${watchAssets.length - 3}
              more asset${watchAssets.length - 3 !== 1 ? "s" : ""}
              requiring attention
            </div>
          `
          : ""
      }

    `;


  } catch (err) {

    console.error(
      "DAILY BRIEF RELIABILITY ERROR:",
      err
    );

    countEl.textContent = "—";

    content.innerHTML = `
      <span class="daily-brief-warning">
        Unable to load reliability data.
      </span>
    `;

  }

}

/* =====================================================
   DAILY BRIEF
   MAINTENANCE PULSE
===================================================== */

async function buildDailyBriefPulse(source, current) {

  const content =
    document.getElementById("dailyBriefPulseContent");

  if (!content) return;

  const tasks =
    Array.isArray(state.tasksData)
      ? state.tasksData
      : [];

  const executions =
    Array.isArray(state.executionsData)
      ? state.executionsData
      : [];

  const assets =
    Array.isArray(state.assetsData)
      ? state.assetsData
      : [];


  // =====================
  // DATE REFERENCES
  // =====================

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const next7 = new Date(today);
  next7.setDate(next7.getDate() + 7);
  next7.setHours(23, 59, 59, 999);

  const last30 = new Date(today);
  last30.setDate(last30.getDate() - 30);


  // =====================
  // IDLE ASSETS
  // =====================

  const idleAssetIds = new Set(
    assets
      .filter(a => a.idle_since)
      .map(a => String(a.id))
  );


  // =====================
  // OPEN OVERDUE
  // Exclude idle assets
  // =====================

  const overdueCount = tasks.filter(t => {

    if (!t.due_date) return false;
    if (t.status === "Done") return false;

    if (
      idleAssetIds.has(
        String(t.asset_id)
      )
    ) {
      return false;
    }

    const due =
      new Date(t.due_date);

    if (Number.isNaN(due.getTime())) {
      return false;
    }

    due.setHours(0, 0, 0, 0);

    return due < today;

  }).length;


  // =====================
  // UPCOMING 7D WORKLOAD
  // Exclude idle assets
  // =====================

  const upcoming7 = tasks.filter(t => {

    if (!t.due_date) return false;
    if (t.status === "Done") return false;

    if (
      idleAssetIds.has(
        String(t.asset_id)
      )
    ) {
      return false;
    }

    const due =
      new Date(t.due_date);

    if (Number.isNaN(due.getTime())) {
      return false;
    }

    return due >= today && due <= next7;

  });


  const workloadMinutes =
    upcoming7.reduce(
      (sum, t) =>
        sum + (Number(t.duration_min) || 0),
      0
    );


  // =====================
  // EXECUTIONS LAST 30D
  // =====================

  const executions30 = executions.filter(e => {

    if (!e.executed_at) return false;

    const executedAt =
      new Date(e.executed_at);

    if (Number.isNaN(executedAt.getTime())) {
      return false;
    }

    return executedAt >= last30;
  });


// =====================
// BREAKDOWNS LAST 30D
// New Breakdown Incident Model
//
// 1 Breakdown row = 1 incident
// Restoration executions are NOT
// counted as Breakdowns.
// =====================

let breakdowns30 = null;

try {

  const data = await source;
  if (!current()) return;

  const breakdowns =
    Array.isArray(data)
      ? data
      : [];


  breakdowns30 =
    breakdowns.filter(b => {

      if (!b.started_at) {
        return false;
      }

      const startedAt =
        new Date(b.started_at);

      if (
        Number.isNaN(
          startedAt.getTime()
        )
      ) {
        return false;
      }

      return (
        startedAt >= last30 &&
        startedAt <= new Date()
      );

    }).length;

} catch (err) {

  console.error(
    "DAILY BRIEF PULSE BREAKDOWNS ERROR:",
    err
  );

}

  // =====================
  // PREVENTIVE SHARE
  // =====================

  const preventive30 =
    executions30.filter(e =>
      isPreventive(e)
    ).length;


  const preventiveShare =
    executions30.length > 0
      ? Math.round(
          preventive30 /
          executions30.length *
          100
        )
      : 0;


  // =====================
  // BUILD CONTENT
  // =====================

  content.innerHTML = `

    <div class="daily-brief-pulse-grid">

      <div class="daily-brief-pulse-item">
        <span class="daily-brief-pulse-label">
          Open overdue
        </span>
        <strong>${overdueCount}</strong>
      </div>

      <div class="daily-brief-pulse-item">
        <span class="daily-brief-pulse-label">
          Workload next 7d
        </span>
        <strong>
          ${formatDurationMinutes(workloadMinutes)}
        </strong>
      </div>

      <div class="daily-brief-pulse-item">
        <span class="daily-brief-pulse-label">
          Breakdowns 30d
        </span>
        <strong>${breakdowns30 ?? "—"}</strong>
      </div>

      <div class="daily-brief-pulse-item">
        <span class="daily-brief-pulse-label">
          Preventive share 30d
        </span>
        <strong>${preventiveShare}%</strong>
      </div>

    </div>

  `;
}

/* =====================================================
   DAILY BRIEF
   SAFETY & QUALITY ALERT
   - Overdue Safety / Quality tasks
   - Due within next 7 days
   - IDLE assets are NOT excluded
===================================================== */

function buildDailyBriefSafetyQuality() {

  const content =
    document.getElementById("dailyBriefSafetyContent");

  const countEl =
    document.getElementById("dailyBriefSafetyCount");

  if (!content || !countEl) return;


  const tasks =
    Array.isArray(state.tasksData)
      ? state.tasksData
      : [];


  // =====================
  // DATE RANGE
  // Today → next 7 days
  // =====================

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const dueSoonLimit = new Date(today);
  dueSoonLimit.setDate(
    dueSoonLimit.getDate() + 7
  );
  dueSoonLimit.setHours(23, 59, 59, 999);


  // =====================
  // SAFETY / QUALITY
  // ACTIONABLE TASKS ONLY
  // =====================

  const alertTasks = tasks
    .filter(t => {

      // Safety / Quality classification only
      if (!hasSpecialImpact(t)) {
       return false;
    }


      // Must have due date
      if (!t.due_date) {
        return false;
      }


      const due =
        new Date(t.due_date);

      if (Number.isNaN(due.getTime())) {
        return false;
      }

      due.setHours(0, 0, 0, 0);


      // Only:
      // 1. overdue
      // 2. due today
      // 3. due within next 7 days

      return (
        due < today ||
        (
          due >= today &&
          due <= dueSoonLimit
        )
      );

    })


    // =====================
    // ADD TIMING INFO
    // =====================

    .map(t => {

      const due =
        new Date(t.due_date);

      due.setHours(0, 0, 0, 0);


      const diffDays =
        Math.round(
          (due - today) /
          (24 * 60 * 60 * 1000)
        );


      return {
        ...t,

        dueState:
          diffDays < 0
            ? "overdue"
            : "due_soon",

        dueDays:
          Math.abs(diffDays),

        dueDiff:
          diffDays
      };

    })


    // =====================
    // SORT
    // Oldest overdue first
    // then nearest upcoming
    // =====================

    .sort((a, b) =>
      new Date(a.due_date) -
      new Date(b.due_date)
    );


  // =====================
  // COUNT
  // =====================

  countEl.textContent =
    alertTasks.length;


  // =====================
  // NO ALERTS
  // =====================

  if (alertTasks.length === 0) {

    content.innerHTML = `
      <span class="daily-brief-good">
        ✓ No Safety or Quality maintenance alerts
        requiring attention.
      </span>
    `;

    return;
  }


  // =====================
  // COUNTS
  // =====================

  const overdueCount =
    alertTasks.filter(t =>
      t.dueState === "overdue"
    ).length;


  const dueSoonCount =
    alertTasks.filter(t =>
      t.dueState === "due_soon"
    ).length;

  const safetyCount =
    alertTasks.filter(t =>
        hasSafetyImpact(t)
    ).length;

    const qualityCount =
    alertTasks.filter(t =>
        hasQualityImpact(t)
    ).length;

  // =====================
  // TOP 3 ITEMS
  // =====================

  const topItems =
    alertTasks.slice(0, 3);

  let itemsHtml = "";


  topItems.forEach(t => {

    const impact = normalizeImpact(t.impact);

    const badgeLabel =
    getImpactLabel(impact);

    let badgeClass =
    "daily-brief-impact-quality";

    if (impact === "safety") {
    badgeClass =
        "daily-brief-impact-safety";
    }

    if (impact === "safety_quality") {
    badgeClass =
        "daily-brief-impact-both";
    }

    // =====================
    // TIMING BADGE
    // =====================

    let timingLabel = "";
    let timingClass = "";


    if (t.dueState === "overdue") {

      timingLabel =
        `OVERDUE ${t.dueDays}d`;

      timingClass =
        "daily-brief-impact-overdue";

    } else {

      if (t.dueDiff === 0) {

        timingLabel =
          "DUE TODAY";

      } else {

        timingLabel =
          `DUE ${t.dueDays}d`;
      }

      timingClass =
        "daily-brief-impact-due";
    }


    // =====================
    // ASSET INFO
    // =====================

    const line =
      t.line_code ||
      t.line ||
      "—";

    const machine =
      t.machine_name ||
      t.machine ||
      "Asset";


    // =====================
    // ITEM HTML
    // =====================

    itemsHtml += `

      <div class="daily-brief-safety-item">

        <span class="${badgeClass}">
          ${badgeLabel}
        </span>

        <span class="${timingClass}">
          ${timingLabel}
        </span>

        <div class="daily-brief-safety-main">

          <div class="daily-brief-safety-top">

            <button
              type="button"
              class="daily-brief-focus-asset-link"
              onclick="openAssetViewBySerial('${t.serial_number || ""}')"
              title="Open Asset View"
            >
              ${line} · ${machine}
              ${
                t.section
                  ? `
                    <span class="daily-brief-item-location">
                      ${t.section}
                    </span>
                  `
                  : ""
              }
            </button>            

          </div>

          <div class="daily-brief-item-text">
            ${t.task || "Maintenance task"}
          </div>

        </div>        

      </div>

    `;
  });


  // =====================
  // BUILD CONTENT
  // =====================

  content.innerHTML = `

    <div class="daily-brief-main-message">

      <strong>${alertTasks.length}</strong>
      Safety / Quality maintenance
      item${alertTasks.length !== 1 ? "s" : ""}
      requiring attention.

    </div>


    <div class="daily-brief-metrics">

      <span>
        Overdue:
        <strong>${overdueCount}</strong>
      </span>

      <span>
        Due next 7d:
        <strong>${dueSoonCount}</strong>
      </span>

      <span>
        Safety:
        <strong>${safetyCount}</strong>
      </span>

      <span>
        Quality:
        <strong>${qualityCount}</strong>
      </span>

    </div>


    <div class="daily-brief-safety-list">
      ${itemsHtml}
    </div>


    ${
      alertTasks.length > 3
        ? `
          <div class="daily-brief-more">
            + ${alertTasks.length - 3}
            more Safety / Quality
            item${alertTasks.length - 3 !== 1 ? "s" : ""}
            requiring attention
          </div>
        `
        : ""
    }

  `;
}
/* =====================================================
   DAILY BRIEF – COLLAPSIBLE SECTIONS
===================================================== */

function initDailyBriefCollapsibleSections() {

  const sections = document.querySelectorAll(
    "#dailyBriefContent .daily-brief-section"
  );

  sections.forEach(section => {

    const header = section.querySelector(
      ".daily-brief-section-header"
    );

    const body = section.querySelector(
      ".daily-brief-section-body"
    );

    const icon = section.querySelector(
      ".daily-brief-collapse-icon"
    );

    if (!header || !body) return;

    // Prevent duplicate event listeners
    if (header.dataset.collapseReady === "true") {
      return;
    }

    header.dataset.collapseReady = "true";
    header.setAttribute("role", "button");
    header.tabIndex = 0;
    header.setAttribute("aria-controls", body.id);
    header.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      header.click();
    });

    header.addEventListener("click", () => {

      const isCollapsed =
        section.classList.toggle("collapsed");
      header.setAttribute("aria-expanded", String(!isCollapsed));

      if (icon) {
        icon.textContent = isCollapsed ? "›" : "⌄";
      }

    });
  });
}


/* =====================================================
   DAILY BRIEF – RESET SECTIONS
   Classic opens all sections. Modern starts with secondary lists folded.
===================================================== */

function resetDailyBriefSections() {
  const modern = document.body.dataset.workspaceTheme === "modern";

  document.querySelectorAll(
    "#dailyBriefContent .daily-brief-section"
  ).forEach(section => {

    const collapsed = modern && section.matches("#dailyBriefUpcoming, #dailyBriefReliability");
    section.classList.toggle("collapsed", collapsed);
    section.querySelector(".daily-brief-section-header")
      ?.setAttribute("aria-expanded", String(!collapsed));

    const icon = section.querySelector(
      ".daily-brief-collapse-icon"
    );

    if (icon) {
      icon.textContent = collapsed ? "›" : "⌄";
    }

  });
}
/* =====================================================
   DAILY BRIEF
   TODAY'S FOCUS
===================================================== */

function buildDailyBriefFocus() {

  const content =
    document.getElementById("dailyBriefFocusContent");

  const countEl =
    document.getElementById("dailyBriefFocusCount");

  if (!content || !countEl) return;


  // =====================
  // GET DASHBOARD PRIORITIES
  // =====================

  const assets =
    typeof getTopWorstAssetsDashboard === "function"
      ? getTopWorstAssetsDashboard(20)
      : [];


  if (!Array.isArray(assets) || assets.length === 0) {

    countEl.textContent = "0";

    content.innerHTML = `
      <span class="daily-brief-good">
        ✓ No priority maintenance items require attention today.
      </span>
    `;

    return;
  }


  // =====================
  // ENRICH WITH RISK
  // =====================

  const enriched = assets.map(a => {

    const risk =
      typeof getAssetRiskLevel === "function"
        ? getAssetRiskLevel(a)
        : {
            level: "watch",
            label: "WATCH",
            icon: "🟡"
          };

    return {
      ...a,
      _risk: risk
    };
  });


  // =====================
  // PRIORITY SORT
  // Risk first → Score second
  // =====================

  const priorityMap = {
    critical: 1,
    risk: 2,
    watch: 3,
    stable: 4
  };


  enriched.sort((a, b) => {

    const riskDiff =
      (priorityMap[a._risk.level] ?? 99) -
      (priorityMap[b._risk.level] ?? 99);

    if (riskDiff !== 0) {
      return riskDiff;
    }

    return (
      Number(b.score || 0) -
      Number(a.score || 0)
    );
  });


  // =====================
  // TOP 3 ONLY
  // =====================

  const focusItems =
    enriched.slice(0, 3);

  countEl.textContent =
    focusItems.length;


  // =====================
  // BUILD FOCUS ITEMS
  // =====================

  let itemsHtml = "";


  focusItems.forEach((a, index) => {

    const reasons = [];


    // =====================
    // SAFETY
    // =====================

    if (Number(a.safetyOverdue) > 0) {

      reasons.push(
        `🛡 ${a.safetyOverdue} Safety overdue`
      );

    } else if (Number(a.safetyDueSoon) > 0) {

      reasons.push(
        `🛡 ${a.safetyDueSoon} Safety due soon`
      );
    }


    // =====================
    // QUALITY
    // =====================

    if (Number(a.qualityOverdue) > 0) {

      reasons.push(
        `◆ ${a.qualityOverdue} Quality overdue`
      );

    } else if (Number(a.qualityDueSoon) > 0) {

      reasons.push(
        `◆ ${a.qualityDueSoon} Quality due soon`
      );
    }


    // =====================
    // GENERAL OVERDUE
    // =====================

    if (Number(a.overdue) > 0) {

      reasons.push(
        `🔴 ${a.overdue} overdue`
      );
    }


    // =====================
    // DUE SOON
    // =====================

    if (
      Number(a.dueSoon) > 0 &&
      reasons.length < 3
    ) {

      reasons.push(
        `🟠 ${a.dueSoon} due soon`
      );
    }


    // =====================
    // RECENT BREAKDOWN
    // =====================

    if (
      a.lastBreakdownDays != null &&
      Number(a.lastBreakdownDays) <= 7 &&
      reasons.length < 3
    ) {

      reasons.push(
        `⚡ Breakdown ${a.lastBreakdownDays}d ago`
      );
    }


    // =====================
    // FALLBACK
    // =====================

    if (reasons.length === 0) {

      reasons.push(
        `Priority score ${a.score || 0}`
      );
    }


    const reasonsHtml =
      reasons
        .slice(0, 3)
        .map(reason =>
          `<span class="daily-brief-focus-reason">${reason}</span>`
        )
        .join("");


    // =====================
    // ITEM
    // =====================

    itemsHtml += `

      <div class="daily-brief-focus-item">

        <div class="daily-brief-focus-rank">
          ${index + 1}
        </div>

        <div class="daily-brief-focus-main">

          <div class="daily-brief-focus-top">

            <button
              type="button"
              class="daily-brief-focus-asset-link"
              onclick="openAssetViewBySerial('${a.serial}')"
              title="Open Asset View"
            >
              ${a.line} · ${a.machine}
            </button>

            <span class="daily-brief-focus-risk ${a._risk.level}">
              ${a._risk.icon} ${a._risk.label}
            </span>

          </div>

          <div class="daily-brief-focus-sub">
            SN ${a.serial || "—"}
            • Score ${a.score || 0}
          </div>

          <div class="daily-brief-focus-reasons">
            ${reasonsHtml}
          </div>

        </div>

      </div>

    `;
  });


  // =====================
  // FINAL CONTENT
  // =====================

  content.innerHTML = `

    <div class="daily-brief-main-message">
      Highest maintenance priorities for today's meeting.
    </div>

    <div class="daily-brief-focus-list">
      ${itemsHtml}
    </div>

  `;
}

/* =====================
   EVENTS
===================== */

document
  .getElementById("openDailyBriefBtn")
  ?.addEventListener("click", openDailyBrief);

document
  .getElementById("dailyBriefOkBtn")
  ?.addEventListener("click", closeDailyBrief);

document
  .getElementById("closeDailyBriefX")
  ?.addEventListener("click", closeDailyBrief);
