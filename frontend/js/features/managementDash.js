/* =========================================================
   MANAGEMENT DASHBOARD
========================================================= */

(() => {

  /* =====================
     STATE
  ===================== */

  let foremanTicketsWidgetData = null;
  let foremanTicketsWidgetMessage = "Loading Foreman tickets…";

  const managementState = {
    period: "month",
    area: "all",
    from: null,
    to: null
  };


  /* =====================
     ELEMENTS
  ===================== */

  const periodButtons =
    document.querySelectorAll("[data-management-period]");

  const areaButtons =
    document.querySelectorAll("[data-management-area]");

  const customPeriod =
    document.getElementById("managementCustomPeriod");

  const fromInput =
    document.getElementById("managementFromDate");

  const toInput =
    document.getElementById("managementToDate");

  const applyPeriodBtn =
    document.getElementById("managementApplyPeriodBtn");

  const scopeLabel =
    document.getElementById("managementScopeLabel");


  /* =====================
     HELPERS
  ===================== */

  function formatDateForLabel(date) {

    return date.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

  }


  function getThisWeekRange() {

    const now = new Date();

    const day = now.getDay();

    const diffToMonday =
      day === 0
        ? -6
        : 1 - day;

    const from =
      new Date(now);

    from.setDate(
      now.getDate() + diffToMonday
    );

    from.setHours(
      0,
      0,
      0,
      0
    );

    const to =
      new Date();

    return {
      from,
      to
    };

  }


  function getThisMonthRange() {

    const now = new Date();

    const from =
      new Date(
        now.getFullYear(),
        now.getMonth(),
        1,
        0,
        0,
        0,
        0
      );

    const to =
      new Date();

    return {
      from,
      to
    };

  }


  function getCurrentRange() {

    if (managementState.period === "week") {
      return getThisWeekRange();
    }

    if (managementState.period === "month") {
      return getThisMonthRange();
    }

    if (
      managementState.period === "custom" &&
      managementState.from &&
      managementState.to
    ) {

      return {
        from: new Date(managementState.from),
        to: new Date(managementState.to)
      };

    }

    return null;

  }


  function getAreaLabel() {

    switch (managementState.area) {

      case "litho":
        return "Litho";

      case "crown":
        return "Crown";

      default:
        return "All Plant";

    }

  }


  function updateScopeLabel() {

    if (!scopeLabel) {
      return;
    }

    const range =
      getCurrentRange();

    const area =
      getAreaLabel();

    if (!range) {

      scopeLabel.textContent =
        `Custom Period · ${area}`;

      return;

    }

    scopeLabel.textContent =
      `${formatDateForLabel(range.from)} – ${formatDateForLabel(range.to)} · ${area}`;

  }


  /* =====================
     PERIOD FILTER
  ===================== */

  periodButtons.forEach(btn => {

    btn.addEventListener("click", () => {

      periodButtons.forEach(b => {
        b.classList.remove("active");
      });

      btn.classList.add("active");

      managementState.period =
        btn.dataset.managementPeriod;

      if (managementState.period === "custom") {

        if (customPeriod) {
          customPeriod.style.display = "flex";
        }

      } else {

        if (customPeriod) {
          customPeriod.style.display = "none";
        }

        managementState.from = null;
        managementState.to = null;

      }

        updateScopeLabel();

        if (managementState.period !== "custom") {
        loadManagementDashboardData();
        }

    });

  });


  /* =====================
     AREA FILTER
  ===================== */

  areaButtons.forEach(btn => {

    btn.addEventListener("click", () => {

      areaButtons.forEach(b => {
        b.classList.remove("active");
      });

      btn.classList.add("active");

      managementState.area =
        btn.dataset.managementArea;

        updateScopeLabel();
        loadManagementDashboardData();

    });

  });


  /* =====================
     CUSTOM PERIOD
  ===================== */

  if (applyPeriodBtn) {

    applyPeriodBtn.addEventListener("click", () => {

      if (
        !fromInput?.value ||
        !toInput?.value
      ) {

        alert(
          "Please select both From and To dates."
        );

        return;

      }

      const from =
        new Date(`${fromInput.value}T00:00:00`);

      const to =
        new Date(`${toInput.value}T23:59:59`);

      if (from > to) {

        alert(
          "From date cannot be after To date."
        );

        return;

      }

      managementState.from =
        from.toISOString();

      managementState.to =
        to.toISOString();

      updateScopeLabel();
      loadManagementDashboardData();

    });

  }

/* =========================================================
   WIDGET REGISTRY
========================================================= */

const managementWidgetRegistry = {
  breakdown_trends: {key:"breakdown_trends",title:"Breakdown Trends",subtitle:"BD incidents by start date",sizeClass:"management-widget-medium"},

  foreman_tickets: {
    key: "foreman_tickets",
    title: "Foreman Tickets",
    subtitle: "Production reports overview",
    sizeClass: "management-widget-large"
  },

  maintenance_mix: {
    key: "maintenance_mix",
    title: "Maintenance Mix",
    subtitle: "Completed maintenance executions",
    sizeClass: "management-widget-medium"
  },

  schedule_delivery: {
    key: "schedule_delivery",
    title: "Schedule Delivery",
    subtitle: "Scheduled maintenance performance",
    sizeClass: "management-widget-large"
  },

  reliability: {
    key: "reliability",
    title: "Reliability",
    subtitle: "Breakdowns and downtime",
    sizeClass: "management-widget-large"
  },

  backlog_health: {
    key: "backlog_health",
    title: "Backlog Health",
    subtitle: "Open overdue maintenance",
    sizeClass: "management-widget-medium"
  },

  maintenance_effort: {
    key: "maintenance_effort",
    title: "Maintenance Effort by Type",
    subtitle: "Recorded maintenance time by type",
    sizeClass: "management-widget-medium"
  },

  maintenance_workload_forecast: {
    key: "maintenance_workload_forecast",
    title: "Maintenance Workload Forecast",
    subtitle: "Upcoming scheduled work",
    sizeClass: "management-widget-medium"
  },

  downtime_by_line: {
    key: "downtime_by_line",
    title: "Downtime by Line",
    subtitle: "Downtime distribution across production lines",
    sizeClass: "management-widget-large"
  },

  top_assets_downtime: {
    key: "top_assets_downtime",
    title: "Top Assets by Downtime",
    subtitle: "Assets with the highest downtime",
    sizeClass: "management-widget-large"
  }

};

/* =========================================================
   DEFAULT DASHBOARD
========================================================= */

const MANAGEMENT_WIDGET_STORAGE_KEY =
  "astir_management_dashboard_widgets";

const managementDefaultWidgets = [
  "maintenance_mix",
  "schedule_delivery",
  "reliability"
];


/* =========================================================
   WIDGET STORAGE
========================================================= */

function getSavedManagementWidgets() {

  try {

    const saved =
      localStorage.getItem(
        MANAGEMENT_WIDGET_STORAGE_KEY
      );

    if (!saved) {
      return [...managementDefaultWidgets];
    }

    const parsed =
      JSON.parse(saved);

    if (!Array.isArray(parsed)) {
      return [...managementDefaultWidgets];
    }

    return parsed.filter(
      key => managementWidgetRegistry[key]
    );

  } catch (err) {

    console.warn(
      "Could not read management dashboard widgets:",
      err
    );

    return [...managementDefaultWidgets];

  }

}


function saveManagementWidgets(widgetKeys) {

  localStorage.setItem(
    MANAGEMENT_WIDGET_STORAGE_KEY,
    JSON.stringify(widgetKeys)
  );

}


/* =========================================================
   CURRENT WIDGETS
========================================================= */

let managementVisibleWidgets =
  getSavedManagementWidgets();


/* =========================================================
   CREATE WIDGET CARD
========================================================= */

function createManagementWidgetCard(widgetKey) {

  const config =
    managementWidgetRegistry[widgetKey];

  if (!config) {
    return null;
  }

  const card =
    document.createElement("section");

  card.className =
    `management-widget ${config.sizeClass}`;

  card.dataset.widgetKey =
    config.key;
    card.draggable = true;


  const header =
    document.createElement("div");

  header.className =
    "management-widget-header";


  const titleWrap =
    document.createElement("div");


  const title =
    document.createElement("div");

  title.className =
    "management-widget-title";

  title.textContent =
    config.title;


  const subtitle =
    document.createElement("div");

  subtitle.className =
    "management-widget-subtitle";

  subtitle.textContent =
    config.subtitle;


  titleWrap.append(
    title,
    subtitle
  );


  const removeBtn =
    document.createElement("button");

  removeBtn.type =
    "button";

  removeBtn.className =
    "management-widget-remove-btn";

  removeBtn.title =
    "Remove widget";

  removeBtn.textContent =
    "×";

  removeBtn.addEventListener(
    "click",
    () => {
      removeManagementWidget(
        widgetKey
      );
    }
  );


  header.append(
    titleWrap,
    removeBtn
  );


  const body =
    document.createElement("div");

  body.className =
    "management-widget-body management-widget-placeholder";

  body.id =
    `management-widget-${widgetKey}`;

  body.textContent =
    "Widget data will appear here";


  card.append(
    header,
    body
  );

  if (widgetKey === "foreman_tickets") {
    card.id = "managementForemanTickets";
    header.classList.add("mft-header");
    body.id = "managementForemanTicketsBody";
    body.className = "management-widget-body";
    body.setAttribute("aria-live", "polite");
    const scope = document.createElement("span");
    scope.id = "managementForemanTicketsScope";
    titleWrap.appendChild(scope);
    const footer = document.createElement("footer");
    footer.className = "mft-footer";
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = "View Production Reports";
    open.title = "Open Production Reports with its own filters";
    const target = document.getElementById("maintenanceReportsTabBtn");
    open.hidden = !target || target.disabled || getComputedStyle(target).display === "none";
    open.addEventListener("click", () => {
      const tab = document.getElementById("maintenanceReportsTabBtn");
      if (tab && !tab.disabled && getComputedStyle(tab).display !== "none") tab.click();
    });
    footer.appendChild(open);
    card.appendChild(footer);
  }

  return card;

}


/* =========================================================
   RENDER WIDGETS
========================================================= */

function renderManagementWidgets() {

  const grid =
    document.getElementById(
      "managementWidgetGrid"
    );

  if (!grid) {
    return;
  }


  /* =====================
     REBUILD GRID
  ===================== */

  grid.innerHTML = "";


  managementVisibleWidgets.forEach(
    widgetKey => {

      const card =
        createManagementWidgetCard(
          widgetKey
        );

      if (card) {
        grid.appendChild(card);
      }

    }
  );


  /* =====================
     DRAG & DROP
  ===================== */

  enableManagementWidgetDragDrop();


  /* =====================
     RE-RENDER REAL DATA

     Important:
     renderManagementWidgets()
     recreates the DOM cards.

     Therefore every widget that
     has already loaded data must
     be rendered again.
  ===================== */

  renderManagementMaintenanceMix();
  renderManagementScheduleDelivery();
  renderManagementReliability();
  renderManagementBacklogHealth();
  renderManagementMaintenanceEffort();
  renderManagementWorkloadForecast();
  renderManagementForemanTickets();
  mgMountVisible();

}

/* =========================================================
   WIDGET DRAG & DROP
========================================================= */

let draggedManagementWidgetKey = null;


function enableManagementWidgetDragDrop() {

  const grid =
    document.getElementById(
      "managementWidgetGrid"
    );

  if (!grid) {
    return;
  }

  const cards =
    grid.querySelectorAll(
      ".management-widget"
    );


  cards.forEach(card => {

    card.addEventListener(
      "dragstart",
      e => {

        draggedManagementWidgetKey =
          card.dataset.widgetKey;

        card.classList.add(
          "management-widget-dragging"
        );

        e.dataTransfer.effectAllowed =
          "move";

      }
    );


    card.addEventListener(
      "dragend",
      () => {

        draggedManagementWidgetKey =
          null;

        card.classList.remove(
          "management-widget-dragging"
        );

        document
          .querySelectorAll(
            ".management-widget-drag-over"
          )
          .forEach(el => {
            el.classList.remove(
              "management-widget-drag-over"
            );
          });

      }
    );


    card.addEventListener(
      "dragover",
      e => {

        e.preventDefault();

        if (
          !draggedManagementWidgetKey ||
          draggedManagementWidgetKey ===
            card.dataset.widgetKey
        ) {
          return;
        }

        card.classList.add(
          "management-widget-drag-over"
        );

      }
    );


    card.addEventListener(
      "dragleave",
      () => {

        card.classList.remove(
          "management-widget-drag-over"
        );

      }
    );


    card.addEventListener(
      "drop",
      e => {

        e.preventDefault();

        card.classList.remove(
          "management-widget-drag-over"
        );


        const targetKey =
          card.dataset.widgetKey;

        if (
          !draggedManagementWidgetKey ||
          draggedManagementWidgetKey ===
            targetKey
        ) {
          return;
        }


        const fromIndex =
          managementVisibleWidgets.indexOf(
            draggedManagementWidgetKey
          );

        const toIndex =
          managementVisibleWidgets.indexOf(
            targetKey
          );


        if (
          fromIndex === -1 ||
          toIndex === -1
        ) {
          return;
        }


        const reordered =
          [...managementVisibleWidgets];

        const [moved] =
          reordered.splice(
            fromIndex,
            1
          );

        reordered.splice(
          toIndex,
          0,
          moved
        );


        managementVisibleWidgets =
          reordered;


        saveManagementWidgets(
          managementVisibleWidgets
        );


        renderManagementWidgets();

      }
    );

  });

}

/* =========================================================
   ADD / REMOVE WIDGET
========================================================= */

function addManagementWidget(widgetKey) {

  if (
    !managementWidgetRegistry[widgetKey]
  ) {
    return;
  }

  if (
    managementVisibleWidgets.includes(
      widgetKey
    )
  ) {
    return;
  }

  managementVisibleWidgets.push(
    widgetKey
  );

  saveManagementWidgets(
    managementVisibleWidgets
  );

  renderManagementWidgets();

}


function removeManagementWidget(widgetKey) {

  managementVisibleWidgets =
    managementVisibleWidgets.filter(
      key => key !== widgetKey
    );

  saveManagementWidgets(
    managementVisibleWidgets
  );

  renderManagementWidgets();

}


/* =========================================================
   ADD WIDGET DIALOG
========================================================= */

function openManagementWidgetPicker() {

  const available =
    Object.values(
      managementWidgetRegistry
    ).filter(
      widget =>
        !managementVisibleWidgets.includes(
          widget.key
        )
    );

  if (available.length === 0) {

    alert(
      "All available widgets are already visible."
    );

    return;

  }


  const overlay =
    document.createElement("div");

  overlay.className =
    "management-widget-picker-overlay";


  const dialog =
    document.createElement("div");

  dialog.className =
    "management-widget-picker";


  const header =
    document.createElement("div");

  header.className =
    "management-widget-picker-header";


  const title =
    document.createElement("div");

  title.className =
    "management-widget-picker-title";

  title.textContent =
    "Add Widget";


  const closeBtn =
    document.createElement("button");

  closeBtn.type =
    "button";

  closeBtn.className =
    "management-widget-picker-close";

  closeBtn.textContent =
    "×";

  closeBtn.addEventListener(
    "click",
    () => {
      overlay.remove();
    }
  );


  header.append(
    title,
    closeBtn
  );


  const list =
    document.createElement("div");

  list.className =
    "management-widget-picker-list";


  available.forEach(widget => {

    const item =
      document.createElement("button");

    item.type =
      "button";

    item.className =
      "management-widget-picker-item";


    const textWrap =
      document.createElement("div");


    const itemTitle =
      document.createElement("div");

    itemTitle.className =
      "management-widget-picker-item-title";

    itemTitle.textContent =
      widget.title;


    const itemSubtitle =
      document.createElement("div");

    itemSubtitle.className =
      "management-widget-picker-item-subtitle";

    itemSubtitle.textContent =
      widget.subtitle;


    textWrap.append(
      itemTitle,
      itemSubtitle
    );


    const addMark =
      document.createElement("div");

    addMark.className =
      "management-widget-picker-add";

    addMark.textContent =
      "+";


    item.append(
      textWrap,
      addMark
    );


    item.addEventListener(
      "click",
      () => {

        addManagementWidget(
          widget.key
        );

        overlay.remove();

      }
    );


    list.appendChild(item);

  });


  dialog.append(
    header,
    list
  );

  overlay.appendChild(dialog);

  document.body.appendChild(
    overlay
  );


  overlay.addEventListener(
    "click",
    e => {

      if (e.target === overlay) {
        overlay.remove();
      }

    }
  );

}


/* =========================================================
   ADD WIDGET BUTTON
========================================================= */

const addWidgetBtn =
  document.getElementById(
    "managementAddWidgetBtn"
  );

if (addWidgetBtn) {

  addWidgetBtn.addEventListener(
    "click",
    openManagementWidgetPicker
  );

}

/* =========================================================
   MANAGEMENT DASHBOARD DATA
========================================================= */

    const managementDashboardData = {
    maintenance_mix: null,
    schedule_delivery: null,
    reliability: null,
    backlog_health: null,
    maintenance_effort: null
    };

/* =========================================================
   LOAD MANAGEMENT DASHBOARD DATA
========================================================= */

let foremanTicketRequest = 0;

function renderManagementForemanTickets(data = mgData('foreman_tickets'), message = mgMessages.foreman_tickets || 'Loading Foreman tickets…') {
  foremanTicketsWidgetData = data;
  foremanTicketsWidgetMessage = message;
  const body = document.getElementById("managementForemanTicketsBody");
  const scope = document.getElementById("managementForemanTicketsScope");
  if (!body) return;
  if (scope) scope.textContent = mgCaption('foreman_tickets');
  if (!data) {
    body.replaceChildren();
    const note = document.createElement("p");
    note.className = "mft-message";
    note.textContent = message;
    body.appendChild(note);
    return;
  }
  const count = key => Math.max(0, Math.trunc(Number(data[key]) || 0));
  const total = count("submitted"), fresh = count("new_count"), review = count("under_review");
  const converted = count("converted"), closed = count("closed");
  const bd = count("breakdown"), task = count("planned_task"), other = count("other_conversion");
  const rate = total ? (converted / total * 100).toFixed(1) + "%" : "—";
  const percent = n => converted ? Math.min(100, n / converted * 100) : 0;
  body.innerHTML = `
    <div class="mft-totals">
      <div><strong>${total}</strong><span>Submitted</span></div>
      <div class="mft-awaiting"><strong>${fresh + review}</strong><span>Awaiting review</span><small>${fresh} New · ${review} Under review</small></div>
      <div class="mft-converted"><strong>${converted}</strong><span>Converted</span></div>
      <div><strong>${closed}</strong><span>Closed without conversion</span></div>
    </div>
    <div class="mft-outcomes">
      <div class="mft-breakdown"><h4>Conversion breakdown</h4>
        <div class="mft-bar" aria-hidden="true">
          <span class="mft-bd" style="width:${percent(bd)}%"></span>
          <span class="mft-task" style="width:${percent(task)}%"></span>
          <span class="mft-other" style="width:${percent(other)}%"></span>
        </div>
        <div class="mft-legend"><span class="mft-bd-label">BD <strong>${bd}</strong></span><span class="mft-task-label">Task <strong>${task}</strong></span>${other ? `<span>Other <strong>${other}</strong></span>` : ""}</div>
      </div>
      <div class="mft-rate"><h4>Conversion rate</h4><strong>${rate}</strong><small>${converted} of ${total} submitted tickets</small></div>
    </div>
    <div class="mft-flags"><span>${count("urgent")} Urgent</span><span>${count("stopped")} Production stopped</span></div>
    ${count("other_status") ? `<p class="mft-message">${count("other_status")} tickets have another status.</p>` : ""}
    ${total ? "" : '<p class="mft-message">No tickets submitted in this period and area.</p>'}
    <p class="mft-note">Tickets submitted in selected period · Current outcome. Urgent and stopped are overlapping flags.</p>`;
}


async function loadManagementDashboardData() {
  await Promise.all(managementVisibleWidgets.map(key=>mgLoad(key,true)));
}

/* =========================================================
   MANAGEMENT AUTO REFRESH
========================================================= */

const MANAGEMENT_REFRESH_INTERVAL =
  90 * 1000; // 90 seconds


let managementRefreshTimer =
  null;


/* =====================
   CHECK IF MANAGEMENT
   IS CURRENTLY VISIBLE
===================== */

function isManagementDashboardVisible() {

  const panel =
    document.getElementById(
      "tab-management"
    );


  if (!panel) {
    return false;
  }


  return (
    panel.style.display !== "none" &&
    !document.hidden
  );

}


/* =====================
   START AUTO REFRESH
===================== */

function startManagementAutoRefresh() {

  /*
    Prevent duplicate timers
  */
  if (managementRefreshTimer) {

    clearInterval(
      managementRefreshTimer
    );

  }


  managementRefreshTimer =
    setInterval(
      () => {

        if (
          !isManagementDashboardVisible()
        ) {
          return;
        }


        loadManagementDashboardData({
          silent: true
        });

      },
      MANAGEMENT_REFRESH_INTERVAL
    );

}


/* =====================
   REFRESH WHEN USER
   RETURNS TO BROWSER TAB
===================== */

document.addEventListener(
  "visibilitychange",
  () => {

    if (
      document.hidden ||
      !isManagementDashboardVisible()
    ) {
      return;
    }


    loadManagementDashboardData({
      silent: true
    });

  }
);


/* =====================
   INIT AUTO REFRESH
===================== */

document.addEventListener(
  "DOMContentLoaded",
  () => {

    startManagementAutoRefresh();

  }
);


/* =========================================================
   MAINTENANCE MIX
========================================================= */

function renderManagementMaintenanceMix() {

  const container =
    document.getElementById(
      "management-widget-maintenance_mix"
    );

  if (!container) {
    return;
  }


  const mix =
    mgData('maintenance_mix');


  if (!mix) {

    container.className =
      "management-widget-body management-widget-placeholder";

    container.textContent =
      "Widget data will appear here";

    return;

  }


  const total =
    Number(mix.total) || 0;

  const preventive =
    Number(mix.preventive) || 0;

  const planned =
    Number(mix.planned) || 0;

  const corrective =
    Number(mix.corrective) || 0;


  /* =====================
     EMPTY STATE
  ===================== */

  if (total <= 0) {

    container.className =
      "management-widget-body";

    container.innerHTML = `
      <div class="management-widget-empty">
        No completed maintenance executions
        during the selected period.
      </div>
    `;

    return;

  }


  /* =====================
     DONUT CONFIG
  ===================== */

  const items = [

    {
      label: "Preventive",
      value: preventive,
      color: "#2f80ed",
      textColor: "#ffffff"
    },

    {
      label: "Planned",
      value: planned,
      color: "#ffc156",
      textColor: "#172033"
    },

    {
      label: "Corrective",
      value: corrective,
      color: "#ff4848",
      textColor: "#ffffff"
    }

  ];


  const centerX = 90;
  const centerY = 90;

  const radius = 59;

  const strokeWidth = 36;

  const circumference =
    2 * Math.PI * radius;


  let cumulative = 0;


  /* =====================
     BUILD SEGMENTS
  ===================== */

  const segments =
    items

      .filter(item =>
        item.value > 0
      )

      .map(item => {

        const value =
          Number(item.value) || 0;

        const percent =
          value / total;

        const pct =
          Math.round(
            percent * 100
          );


        const dash =
          circumference * percent;


        const offset =
          -circumference * cumulative;


        /* =====================
           LABEL POSITION
        ===================== */

        const midAngle =
          (
            cumulative +
            percent / 2
          ) *
          2 *
          Math.PI;


        const labelX =
          centerX +
          radius *
          Math.sin(midAngle);


        const labelY =
          centerY -
          radius *
          Math.cos(midAngle);


        cumulative += percent;


        return {

          circle: `

            <circle
              cx="${centerX}"
              cy="${centerY}"
              r="${radius}"

              fill="none"

              stroke="${item.color}"
              stroke-width="${strokeWidth}"

              stroke-dasharray="
                ${dash}
                ${circumference - dash}
              "

              stroke-dashoffset="${offset}"

              transform="
                rotate(
                  -90
                  ${centerX}
                  ${centerY}
                )
              "
            />

          `,


          label: `

            <g
              text-anchor="middle"

              fill="${item.textColor}"

              style="
                pointer-events:none;
              "
            >

              <text
                x="${labelX}"
                y="${labelY - 2}"

                font-size="12"

                font-weight="800"
              >
                ${value}
              </text>


              <text
                x="${labelX}"
                y="${labelY + 10}"

                font-size="9"

                font-weight="700"
              >
                ${pct}%
              </text>

            </g>

          `

        };

      });


  const circles =
    segments
      .map(segment =>
        segment.circle
      )
      .join("");


  const labels =
    segments
      .map(segment =>
        segment.label
      )
      .join("");


  /* =====================
     LEGEND
  ===================== */

  const legend =
    items
      .map(item => {

        const cssClass =
          item.label
            .toLowerCase();

        return `

          <div class="management-mix-legend-row">

            <span
              class="
                management-mix-dot
                ${cssClass}
              "
            ></span>

            <span>
              ${item.label}
            </span>

          </div>

        `;

      })
      .join("");


  /* =====================
     FINAL CONTENT
  ===================== */

  container.className =
    "management-widget-body";


  container.innerHTML = `

    <div class="management-mix-layout">

      <!-- DONUT -->

      <div class="management-mix-chart-wrap">

        <svg
          class="management-mix-svg"

          viewBox="0 0 180 180"

          role="img"

          aria-label="Maintenance Mix"
        >

          <!-- BACKGROUND -->

          <circle
            cx="${centerX}"
            cy="${centerY}"
            r="${radius}"

            fill="none"

            stroke="#21262d"
            stroke-width="${strokeWidth}"
          />


          <!-- SEGMENTS -->

          ${circles}


          <!-- VALUES -->

          ${labels}


          <!-- CENTER TOTAL -->

          <text
            x="${centerX}"
            y="86"

            text-anchor="middle"

            class="management-mix-center-value"
          >
            ${total}
          </text>


          <text
            x="${centerX}"
            y="103"

            text-anchor="middle"

            class="management-mix-center-label"
          >
            COMPLETED
          </text>

        </svg>

      </div>


      <!-- LEGEND -->

      <div class="management-mix-legend">

        ${legend}

      </div>

    </div>

  `;

}

/* =========================================================
   SCHEDULE DELIVERY
========================================================= */

function renderManagementScheduleDelivery() {

  const container =
    document.getElementById(
      "management-widget-schedule_delivery"
    );

  if (!container) {
    return;
  }


  const delivery =
    mgData('schedule_delivery');


  if (!delivery) {

    container.className =
      "management-widget-body management-widget-placeholder";

    container.textContent =
      "Widget data will appear here";

    return;

  }


  const total =
    delivery.total || {};

  const preventive =
    delivery.preventive || {};

  const planned =
    delivery.planned || {};


  const safeNumber = value => {

    const n =
      Number(value);

    return Number.isFinite(n)
      ? n
      : 0;

  };


  const scheduledDue =
    safeNumber(
      total.scheduledDue
    );

  const fulfilled =
    safeNumber(
      total.fulfilled
    );

  const outstanding =
    safeNumber(
      total.outstanding
    );

  const backlogRecovered =
    safeNumber(
      total.backlogRecovered
    );

  const fulfillmentRate =
    Math.max(
      0,
      Math.min(
        100,
        safeNumber(
          total.fulfillmentRate
        )
      )
    );

  const totalDelivered =
    safeNumber(
      total.totalDelivered
    );


  const preventiveDelivered =
    safeNumber(
      preventive.totalDelivered
    );

  const plannedDelivered =
    safeNumber(
      planned.totalDelivered
    );


  const preventivePct =
    totalDelivered > 0

      ? Math.round(
          preventiveDelivered *
          100 /
          totalDelivered
        )

      : 0;


  const plannedPct =
    totalDelivered > 0

      ? Math.round(
          plannedDelivered *
          100 /
          totalDelivered
        )

      : 0;


  /*
    Gauge geometry
  */

  const radius = 54;

  const circumference =
    Math.PI * radius;

  const progress =
    circumference *
    fulfillmentRate /
    100;


  container.className =
    "management-widget-body";


  container.innerHTML = `

    <div class="management-schedule-layout">

      <!-- =====================
           LEFT / GAUGE
      ===================== -->

      <div class="management-schedule-gauge-panel">

        <svg
          class="management-schedule-gauge"
          viewBox="0 0 140 92"
          role="img"
          aria-label="Schedule fulfillment ${fulfillmentRate}%"
        >

          <!-- BACKGROUND ARC -->

          <path
            d="
              M 16 78
              A 54 54
              0 0 1
              124 78
            "
            fill="none"
            stroke="#263241"
            stroke-width="15"
            stroke-linecap="round"
          />


          <!-- VALUE ARC -->

          <path
            d="
              M 16 78
              A 54 54
              0 0 1
              124 78
            "
            fill="none"
            stroke="#22c55e"
            stroke-width="15"
            stroke-linecap="round"

            pathLength="100"

            stroke-dasharray="
              ${fulfillmentRate}
              ${100 - fulfillmentRate}
            "
          />


          <!-- VALUE -->

          <text
            x="70"
            y="57"
            text-anchor="middle"
            class="management-schedule-gauge-value"
          >
            ${fulfillmentRate}%
          </text>


          <text
            x="70"
            y="73"
            text-anchor="middle"
            class="management-schedule-gauge-label"
          >
            FULFILLMENT
          </text>

        </svg>


        <div class="management-schedule-gauge-footer">

          <div>

            <strong>
              ${fulfilled}
            </strong>

            <span>
              FULFILLED
            </span>

          </div>


          <div>

            <strong>
              ${scheduledDue}
            </strong>

            <span>
              SCHEDULED
            </span>

          </div>

        </div>

      </div>


      <!-- =====================
           RIGHT / KPIs
      ===================== -->

      <div class="management-schedule-right">


        <!-- TOP METRICS -->

        <div class="management-schedule-kpi-grid">


          <div class="management-schedule-kpi">

            <div class="management-schedule-kpi-icon blue">
              ▣
            </div>

            <div>

              <strong>
                ${scheduledDue}
              </strong>

              <span>
                Scheduled Due
              </span>

            </div>

          </div>


          <div class="management-schedule-kpi">

            <div class="management-schedule-kpi-icon green">
              ✓
            </div>

            <div>

              <strong>
                ${fulfilled}
              </strong>

              <span>
                Fulfilled
              </span>

            </div>

          </div>


          <div class="management-schedule-kpi">

            <div class="management-schedule-kpi-icon amber">
              ⌛
            </div>

            <div>

              <strong>
                ${outstanding}
              </strong>

              <span>
                Outstanding
              </span>

            </div>

          </div>

        </div>


        <!-- LOWER ROW -->

        <div class="management-schedule-lower">


          <!-- BACKLOG -->

          <div class="management-schedule-backlog">

            <div class="management-schedule-kpi-icon cyan">
              ↗
            </div>

            <div>

              <strong>
                ${backlogRecovered}
              </strong>

              <span>
                Backlog Recovered
              </span>

            </div>

          </div>


          <!-- DELIVERED BY TYPE -->

          <div class="management-schedule-type-panel">

            <div class="management-schedule-type-title">
              Delivered by Type
            </div>


            <div class="management-schedule-type-row">

              <div class="management-schedule-type-label">

                <span class="management-mix-dot preventive"></span>

                Preventive

              </div>

              <strong>
                ${preventiveDelivered}
              </strong>

              <span>
                ${preventivePct}%
              </span>

            </div>


            <div class="management-schedule-type-row">

              <div class="management-schedule-type-label">

                <span class="management-mix-dot planned"></span>

                Planned

              </div>

              <strong>
                ${plannedDelivered}
              </strong>

              <span>
                ${plannedPct}%
              </span>

            </div>


            <div class="management-schedule-type-total">

              Total Delivered

              <strong>
                ${totalDelivered}
              </strong>

            </div>

          </div>

        </div>

      </div>

    </div>

  `;

}

/* =========================================================
   RELIABILITY
========================================================= */

function renderManagementReliability() {

  const container =
    document.getElementById(
      "management-widget-reliability"
    );

  if (!container) {
    return;
  }


  const reliability =
    mgData('reliability');


  if (!reliability) {

    container.className =
      "management-widget-body management-widget-placeholder";

    container.textContent =
      "Widget data will appear here";

    return;
  }


  const totalIncidents =
    Number(
      reliability.total_incidents
    ) || 0;


  const activeIncidents =
    Number(
      reliability.active_incidents
    ) || 0;


  const effectiveDownSeconds =
    Number(
      reliability.effective_down_seconds
    ) || 0;


  const lines =
    Array.isArray(
      reliability.downtime_by_line
    )
      ? reliability.downtime_by_line
      : [];


  /* =====================
     FORMAT DOWNTIME
  ===================== */

  function formatDownTime(seconds) {

    const total =
      Math.max(
        0,
        Math.round(
          Number(seconds) || 0
        )
      );

    const hours =
      Math.floor(
        total / 3600
      );

    const minutes =
      Math.floor(
        (total % 3600) / 60
      );


    if (hours > 0 && minutes > 0) {
      return `${hours}h ${minutes}m`;
    }

    if (hours > 0) {
      return `${hours}h`;
    }

    return `${minutes}m`;
  }


  /* =====================
     MAX LINE DOWNTIME
  ===================== */

  const maxDown =
    lines.length > 0

      ? Math.max(
          ...lines.map(
            row =>
              Number(
                row.effective_down_seconds
              ) || 0
          )
        )

      : 0;


  /* =====================
     LINE BARS
  ===================== */

  const linesHtml =
    lines.length > 0

      ? lines.map(row => {

          const seconds =
            Number(
              row.effective_down_seconds
            ) || 0;

          const incidents =
            Number(
              row.incidents
            ) || 0;


          const width =
            maxDown > 0

              ? Math.max(
                  3,
                  seconds *
                  100 /
                  maxDown
                )

              : 0;


          return `

            <div class="management-reliability-line-row">

              <div class="management-reliability-line-name">
                ${row.line || "—"}
              </div>


              <div class="management-reliability-line-track">

                <div
                  class="management-reliability-line-fill"
                  style="width:${width}%"
                ></div>

              </div>


              <div class="management-reliability-line-value">

                <strong>
                  ${formatDownTime(seconds)}
                </strong>

                <span>
                  ${incidents}
                  ${incidents === 1 ? "BD" : "BDs"}
                </span>

              </div>

            </div>

          `;

        }).join("")

      : `

          <div class="management-widget-empty">
            No Breakdown incidents
            during the selected period.
          </div>

        `;


  /* =====================
     FINAL CONTENT
  ===================== */

  container.className =
    "management-widget-body";


  container.innerHTML = `

    <div class="management-reliability-layout">


      <!-- =====================
           TOP KPIs
      ===================== -->

      <div class="management-reliability-kpis">


        <div class="management-reliability-kpi">

          <div class="management-reliability-icon red">
            ⚙
          </div>

          <div>

            <span>
              Breakdowns
            </span>

            <strong>
              ${totalIncidents}
            </strong>

          </div>

        </div>


        <div class="management-reliability-kpi">

          <div class="management-reliability-icon blue">
            ◷
          </div>

          <div>

            <span>
              Effective DOWN
            </span>

            <strong>
              ${formatDownTime(
                effectiveDownSeconds
              )}
            </strong>

          </div>

        </div>


        <div class="management-reliability-kpi">

          <div class="management-reliability-icon amber">
            !
          </div>

          <div>

            <span>
              Active Incidents
            </span>

            <strong>
              ${activeIncidents}
            </strong>

            <small>
              Active now
            </small>

          </div>

        </div>

      </div>


      <!-- =====================
           DOWNTIME BY LINE
      ===================== -->

      <div class="management-reliability-lines">

        <div class="management-reliability-lines-title">

          <span>
            ▮▮
          </span>

          Downtime by Line

        </div>


        <div class="management-reliability-lines-body">

          ${linesHtml}

        </div>

      </div>

    </div>

  `;

}

/* =========================================================
   BACKLOG HEALTH
========================================================= */

function renderManagementBacklogHealth() {

  const container =
    document.getElementById(
      "management-widget-backlog_health"
    );

  if (!container) {
    return;
  }


  const backlog =
    mgData('backlog_health');


  if (!backlog) {

    container.className =
      "management-widget-body management-widget-placeholder";

    container.textContent =
      "Widget data will appear here";

    return;
  }


  const overdueTasks =
    Number(backlog.overdue_tasks) || 0;

  const workloadMinutes =
    Number(backlog.workload_minutes) || 0;

  const days1to7 =
    Number(backlog.age?.days_1_7) || 0;

  const days8to30 =
    Number(backlog.age?.days_8_30) || 0;

  const over30 =
    Number(backlog.age?.over_30) || 0;

  const safetyOverdue =
    Number(backlog.safety_overdue) || 0;

  const qualityOverdue =
    Number(backlog.quality_overdue) || 0;


  /* =====================
     WORKLOAD
  ===================== */

  const workloadHours =
    workloadMinutes / 60;

  const workloadLabel =
    workloadHours >= 10
      ? `${workloadHours.toFixed(1)} h`
      : `${workloadHours.toFixed(1)} h`;


  /* =====================
     AGE BAR WIDTHS
  ===================== */

  const maxAge =
    Math.max(
      days1to7,
      days8to30,
      over30,
      1
    );


  const pct1to7 =
    days1to7 / maxAge * 100;

  const pct8to30 =
    days8to30 / maxAge * 100;

  const pctOver30 =
    over30 / maxAge * 100;


  container.className =
    "management-widget-body";


  container.innerHTML = `

    <div class="management-backlog-layout">


      <!-- =====================
           SUMMARY
      ===================== -->

      <div class="management-backlog-summary">

        <div class="management-backlog-overdue">

          <strong>
            ${overdueTasks}
          </strong>

          <span>
            OVERDUE TASKS
          </span>

        </div>


        <div class="management-backlog-workload">

          <div class="management-backlog-icon blue">
            ◷
          </div>

          <div>

            <span>
              Estimated workload
            </span>

            <strong>
              ${workloadLabel}
            </strong>

          </div>

        </div>

      </div>


      <!-- =====================
           AGE OF BACKLOG
      ===================== -->

      <div class="management-backlog-age">

        <div class="management-backlog-section-title">
          Age of Backlog
        </div>


        <div class="management-backlog-age-row">

          <span class="management-backlog-age-label">
            1–7 days
          </span>

          <div class="management-backlog-track">

            <div
              class="management-backlog-fill age-1"
              style="width:${pct1to7}%"
            ></div>

          </div>

          <strong>
            ${days1to7}
          </strong>

        </div>


        <div class="management-backlog-age-row">

          <span class="management-backlog-age-label">
            8–30 days
          </span>

          <div class="management-backlog-track">

            <div
              class="management-backlog-fill age-2"
              style="width:${pct8to30}%"
            ></div>

          </div>

          <strong>
            ${days8to30}
          </strong>

        </div>


        <div class="management-backlog-age-row">

          <span class="management-backlog-age-label">
            &gt;30 days
          </span>

          <div class="management-backlog-track">

            <div
              class="management-backlog-fill age-3"
              style="width:${pctOver30}%"
            ></div>

          </div>

          <strong>
            ${over30}
          </strong>

        </div>

      </div>


      <!-- =====================
           EXPOSURE
      ===================== -->

      <div class="management-backlog-exposure">


        <div class="management-backlog-exposure-card">

          <div class="management-backlog-icon red">
            !
          </div>

          <div>

            <span>
              Safety overdue
            </span>

            <strong>
              ${safetyOverdue}
            </strong>

          </div>

        </div>


        <div class="management-backlog-exposure-card">

          <div class="management-backlog-icon amber">
            ◆
          </div>

          <div>

            <span>
              Quality overdue
            </span>

            <strong>
              ${qualityOverdue}
            </strong>

          </div>

        </div>


      </div>

    </div>

  `;

}

/* =========================================================
   MAINTENANCE EFFORT BY TYPE
========================================================= */

function renderManagementMaintenanceEffort() {

  const container =
    document.getElementById(
      "management-widget-maintenance_effort"
    );

  if (!container) {
    return;
  }


  const effort =
    mgData('maintenance_effort');


  if (!effort) {

    container.className =
      "management-widget-body management-widget-placeholder";

    container.textContent =
      "Widget data will appear here";

    return;
  }


  /* =====================
     DATA
  ===================== */

  const totalMinutes =
    Number(
      effort.total_minutes
    ) || 0;


  const totalExecutions =
    Number(
      effort.total_executions
    ) || 0;


  const avgDurationMinutes =
    Number(
      effort.avg_duration_minutes
    ) || 0;


  const preventiveMinutes =
    Number(
      effort.preventive?.minutes
    ) || 0;


  const plannedMinutes =
    Number(
      effort.planned?.minutes
    ) || 0;


  const correctiveMinutes =
    Number(
      effort.corrective?.minutes
    ) || 0;


  /* =====================
     FORMATTERS
  ===================== */

  function formatHours(minutes) {

    return (
      Number(minutes) / 60
    ).toFixed(1) + " h";

  }


  function getPct(minutes) {

    if (totalMinutes <= 0) {
      return 0;
    }

    return Math.round(
      Number(minutes) *
      100 /
      totalMinutes
    );

  }


  function getRatio(minutes) {

    if (totalMinutes <= 0) {
      return 0;
    }

    return (
      Number(minutes) /
      totalMinutes
    );

  }


  const effortItems = [

    {
      label: "Preventive",
      minutes: preventiveMinutes,
      pct: getPct(preventiveMinutes),
      ratio: getRatio(preventiveMinutes),
      color: "#2f80ed"
    },

    {
      label: "Planned",
      minutes: plannedMinutes,
      pct: getPct(plannedMinutes),
      ratio: getRatio(plannedMinutes),
      color: "#ffc156"
    },

    {
      label: "Corrective",
      minutes: correctiveMinutes,
      pct: getPct(correctiveMinutes),
      ratio: getRatio(correctiveMinutes),
      color: "#ff4848"
    }

  ];


  /* =====================
     DONUT
  ===================== */

  const radius = 54;

  const circumference =
    2 * Math.PI * radius;


  let offset = 0;


  function makeSegment(
    ratio,
    color
  ) {

    const length =
      circumference *
      ratio;


    const segment = `

      <circle
        cx="70"
        cy="70"
        r="${radius}"
        fill="none"
        stroke="${color}"
        stroke-width="22"
        stroke-dasharray="
          ${length}
          ${circumference - length}
        "
        stroke-dashoffset="${-offset}"
        transform="rotate(-90 70 70)"
      />

    `;


    offset += length;


    return segment;
  }


  const donutSegments =
    effortItems
      .filter(
        item => item.ratio > 0
      )
      .map(
        item =>
          makeSegment(
            item.ratio,
            item.color
          )
      )
      .join("");


  /* =====================
     DONUT LABELS
  ===================== */

  let cumulativeRatio = 0;


  const donutLabels =
    effortItems

      .filter(
        item => item.ratio > 0
      )

      .map(item => {

        const middleRatio =
          cumulativeRatio +
          item.ratio / 2;


        cumulativeRatio +=
          item.ratio;


        const angle =
          middleRatio *
          360 -
          90;


        const labelRadius = 53;


        const x =
          70 +
          labelRadius *
          Math.cos(
            angle *
            Math.PI /
            180
          );


        const y =
          70 +
          labelRadius *
          Math.sin(
            angle *
            Math.PI /
            180
          );


        return `

          <g
            text-anchor="middle"
            style="pointer-events:none;"
          >

            <text
              x="${x}"
              y="${y - 2}"
              class="management-effort-segment-hours"
            >
              ${formatHours(
                item.minutes
              )}
            </text>


            <text
              x="${x}"
              y="${y + 8}"
              class="management-effort-segment-pct"
            >
              ${item.pct}%
            </text>

          </g>

        `;

      })

      .join("");


  /* =====================
     RENDER
  ===================== */

  container.className =
    "management-widget-body";


  container.innerHTML = `

    <div class="management-effort-layout">


      <!-- =====================
           DONUT
      ===================== -->

      <div class="management-effort-donut-panel">

        <svg
          class="management-effort-donut"
          viewBox="0 0 140 140"
          role="img"
          aria-label="Maintenance Effort by Type"
        >

          <circle
            cx="70"
            cy="70"
            r="${radius}"
            fill="none"
            stroke="#263241"
            stroke-width="22"
          />


          ${donutSegments}

          ${donutLabels}


          <text
            x="70"
            y="66"
            text-anchor="middle"
            class="management-effort-total"
          >
            ${formatHours(
              totalMinutes
            )}
          </text>


          <text
            x="70"
            y="84"
            text-anchor="middle"
            class="management-effort-total-label"
          >
            TOTAL EFFORT
          </text>

        </svg>

      </div>


      <!-- =====================
           LEGEND
      ===================== -->

      <div class="management-effort-types">


        <div class="management-effort-legend-item">

          <span class="management-effort-dot preventive"></span>

          <span>
            Preventive
          </span>

        </div>


        <div class="management-effort-legend-item">

          <span class="management-effort-dot planned"></span>

          <span>
            Planned
          </span>

        </div>


        <div class="management-effort-legend-item">

          <span class="management-effort-dot corrective"></span>

          <span>
            Corrective
          </span>

        </div>


      </div>


      <!-- =====================
           FOOTER KPIs
      ===================== -->

      <div class="management-effort-footer">


        <div>

          <span>
            Total Executions
          </span>

          <strong>
            ${totalExecutions}
          </strong>

        </div>


        <div>

          <span>
            Avg. Duration
          </span>

          <strong>
            ${Math.round(
              avgDurationMinutes
            )} min
          </strong>

        </div>


      </div>

    </div>

  `;
}

/* =========================================================
   MAINTENANCE WORKLOAD FORECAST
========================================================= */

function renderManagementWorkloadForecast() {

  const container =
    document.getElementById(
      "management-widget-maintenance_workload_forecast"
    );


  if (!container) {
    return;
  }


  const forecast =
    mgData('maintenance_workload_forecast');


  if (!forecast) {

    container.className =
      "management-widget-body management-widget-placeholder";

    container.textContent =
      "Widget data will appear here";

    return;
  }


  /* =====================
     DATA
  ===================== */

  const totalTasks =
    Number(
      forecast.total_tasks
    ) || 0;


  const totalMinutes =
    Number(
      forecast.total_minutes
    ) || 0;


  const preventiveTasks =
    Number(
      forecast.preventive?.tasks
    ) || 0;


  const preventiveMinutes =
    Number(
      forecast.preventive?.minutes
    ) || 0;


  const plannedTasks =
    Number(
      forecast.planned?.tasks
    ) || 0;


  const plannedMinutes =
    Number(
      forecast.planned?.minutes
    ) || 0;


  const avgMinutesPerDay =
    Number(
      forecast.avg_minutes_per_day
    ) || 0;


  const overdueTasks =
    Number(
      forecast.overdue_backlog?.tasks
    ) || 0;


  const overdueMinutes =
    Number(
      forecast.overdue_backlog?.minutes
    ) || 0;


  const days =
    Array.isArray(
      forecast.days
    )
      ? forecast.days
      : [];


  const peakDay =
    forecast.peak_day || null;


  /* =====================
     FORMATTERS
  ===================== */

  function formatHours(minutes) {

    return (
      Number(minutes) / 60
    ).toFixed(1) + " h";

  }


  function formatDayLabel(
    dateString
  ) {

    if (!dateString) {
      return "—";
    }


    const date =
      new Date(
        dateString + "T12:00:00"
      );


    if (
      Number.isNaN(
        date.getTime()
      )
    ) {

      return dateString;

    }


    return date.toLocaleDateString(
      "en-GB",
      {
        weekday: "short", day: "2-digit", month: "short"
      }
    );

  }


  function formatPeakDate(
    dateString
  ) {

    if (!dateString) {
      return "—";
    }


    const date =
      new Date(
        dateString + "T12:00:00"
      );


    if (
      Number.isNaN(
        date.getTime()
      )
    ) {

      return dateString;

    }


    return date.toLocaleDateString(
      "en-GB",
      {
        weekday: "short",
        day: "2-digit",
        month: "short"
      }
    );

  }


  /* =====================
   DAILY STACKED BARS
===================== */

const maxDailyMinutes =
  Math.max(
    1,
    ...days.map(
      day =>
        Number(
          day.minutes
        ) || 0
    )
  );


const dailyBars =
  days
    .map(day => {

      const totalMinutes =
        Number(
          day.minutes
        ) || 0;


      const totalTasks =
        Number(
          day.tasks
        ) || 0;


      const preventiveMinutes =
        Number(
          day.preventive?.minutes
        ) || 0;


      const preventiveTasks =
        Number(
          day.preventive?.tasks
        ) || 0;


      const plannedMinutes =
        Number(
          day.planned?.minutes
        ) || 0;


      const plannedTasks =
        Number(
          day.planned?.tasks
        ) || 0;


      const totalHeight =
        totalMinutes > 0
          ? Math.max(
              8,
              Math.round(
                totalMinutes *
                100 /
                maxDailyMinutes
              )
            )
          : 0;


      const preventiveShare =
        totalMinutes > 0
          ? (
              preventiveMinutes /
              totalMinutes
            ) * 100
          : 0;


      const plannedShare =
        totalMinutes > 0
          ? (
              plannedMinutes /
              totalMinutes
            ) * 100
          : 0;


      const isPeak =
        peakDay?.date &&
        day.date === peakDay.date;


      return `

        <div
          class="
            management-forecast-day
            ${isPeak ? "peak" : ""}
          "
        >

          <div
            class="management-forecast-bar-value"
          >
            ${
              totalMinutes > 0
                ? formatHours(
                    totalMinutes
                  )
                : "0"
            }
          </div>


          <div
            class="management-forecast-bar-track"
          >

            <div
              class="management-forecast-stack"
              style="height:${totalHeight}%"
              title="
                Total: ${totalTasks} tasks · ${formatHours(totalMinutes)}
                | Preventive: ${preventiveTasks} tasks · ${formatHours(preventiveMinutes)}
                | Planned: ${plannedTasks} tasks · ${formatHours(plannedMinutes)}
              "
            >

              ${
                preventiveMinutes > 0
                  ? `
                    <div
                      class="management-forecast-bar-segment preventive"
                      style="height:${preventiveShare}%"
                    ></div>
                  `
                  : ""
              }


              ${
                plannedMinutes > 0
                  ? `
                    <div
                      class="management-forecast-bar-segment planned"
                      style="height:${plannedShare}%"
                    ></div>
                  `
                  : ""
              }

            </div>

          </div>


          <div
            class="management-forecast-day-label"
          >
            ${formatDayLabel(
              day.date
            )}
          </div>


          <div
            class="management-forecast-day-tasks"
          >
            ${totalTasks} task${totalTasks === 1 ? "" : "s"}
          </div>

        </div>

      `;

    })
    .join("");

  /* =====================
     RENDER
  ===================== */

  container.className =
    "management-widget-body";


  container.innerHTML = `

    <div class="management-forecast-layout">


      <!-- =====================
           MAIN KPIs
      ===================== -->

      <div class="management-forecast-summary">


        <div class="management-forecast-main-kpi">

          <span>
            Forecast Tasks
          </span>

          <strong>
            ${totalTasks}
          </strong>

        </div>


        <div class="management-forecast-main-kpi">

          <span>
            Forecast Effort
          </span>

          <strong>
            ${formatHours(
              totalMinutes
            )}
          </strong>

        </div>


      </div>


      <!-- =====================
           TYPE SPLIT
      ===================== -->

      <div class="management-forecast-types">


        <div class="management-forecast-type preventive">

          <div>

            <span class="management-forecast-dot preventive"></span>

            Preventive

          </div>

          <strong>
            ${preventiveTasks} tasks
          </strong>

          <small>
            ${formatHours(
              preventiveMinutes
            )}
          </small>

        </div>


        <div class="management-forecast-type planned">

          <div>

            <span class="management-forecast-dot planned"></span>

            Planned

          </div>

          <strong>
            ${plannedTasks} tasks
          </strong>

          <small>
            ${formatHours(
              plannedMinutes
            )}
          </small>

        </div>


      </div>


      <!-- =====================
           7 DAY CHART
      ===================== -->

      <div class="management-forecast-chart">

        ${dailyBars}

      </div>


      <!-- =====================
           KPIs
      ===================== -->

      <div class="management-forecast-footer">


        <div>

          <span>
            Peak Day
          </span>

          <strong>
            ${
              peakDay
                ? formatPeakDate(
                    peakDay.date
                  )
                : "—"
            }
          </strong>

          <small>
            ${
              peakDay
                ? formatHours(
                    peakDay.minutes
                  )
                : "0.0 h"
            }
          </small>

        </div>


        <div>

          <span>
            Avg. / Day
          </span>

          <strong>
            ${formatHours(
              avgMinutesPerDay
            )}
          </strong>

        </div>


      </div>


      <!-- =====================
           OVERDUE BACKLOG
      ===================== -->

      <div class="management-forecast-backlog">

        <div>

          <span>
            Overdue Backlog
          </span>

          <strong>
            ${overdueTasks} tasks ·
            ${formatHours(
              overdueMinutes
            )}
          </strong>

        </div>


        <small>
          Not included in forecast totals
        </small>

      </div>


    </div>

  `;

}

/* Breakdown Trends has its own filters. It never mutates the Management scope. */
const breakdownTrends = {
  period: 'last30', scope: 'all', asset: '', from: '', to: '',
  data: null, pending: null, error: '', expanded: false
};
function btEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function btDay(value = new Date()) {
  if (value === null || value === '') return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(date).map(part => [part.type,part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function btShift(day, count) {
  const date = new Date(day+'T12:00:00Z');
  date.setUTCDate(date.getUTCDate()+count);
  return date.toISOString().slice(0,10);
}
function btValidDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day+'T12:00:00Z')) &&
    new Date(day+'T12:00:00Z').toISOString().slice(0,10) === day;
}
function btRange(today = btDay()) {
  if (breakdownTrends.period === 'lastMonth') {
    const to = btShift(today.slice(0,7)+'-01',-1);
    return {from:to.slice(0,7)+'-01',to};
  }
  if (breakdownTrends.period === 'year') return {from:today.slice(0,4)+'-01-01',to:today};
  if (breakdownTrends.period === 'custom') return {from:breakdownTrends.from,to:breakdownTrends.to};
  return {from:btShift(today,-29),to:today};
}
function btDateLabel(day, short = false) {
  return new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'2-digit',month:'short',...(short?{}:{year:'numeric'})}).format(new Date(day+'T12:00:00Z'));
}
function btDuration(seconds) {
  const minutes = Math.round(Math.max(0,Number(seconds)||0)/60);
  return minutes >= 60 ? Math.floor(minutes/60)+' h '+(minutes%60)+' min' : minutes+' min';
}
function btAssets() {
  const data = breakdownTrends.data;
  if (!data) return [];
  const lines = new Map(data.lines.map(line=>[String(line.id),String(line.code||'').trim().toUpperCase()]));
  const assets = new Map(data.assets.map(asset=>[String(asset.id),{...asset,line:lines.get(String(asset.line_id))||asset.line||''}]));
  // Retain historical/inactive assets represented in the incident list.
  data.incidents.forEach(b=>{
    const id=String(b.asset_id);
    if (!assets.has(id)) assets.set(id,{id:b.asset_id,model:b.asset_model,serial_number:b.asset_serial,line:lines.get(String(b.line_id))||''});
  });
  return [...assets.values()].sort((a,b)=>btAssetLabel(a).localeCompare(btAssetLabel(b)));
}
function btAssetLabel(asset) {
  return [asset.name||asset.description,asset.model,asset.serial_number?'SN '+asset.serial_number:'',asset.line].filter(Boolean).join(' · ');
}
function btSelected(range) {
  const data = breakdownTrends.data;
  if (!data) return [];
  const lines = new Map(data.lines.map(line=>[String(line.id),String(line.code||'').trim().toUpperCase()]));
  return data.incidents.filter(b=>{
    const day = btDay(b.started_at);
    if (!day || day<range.from || day>range.to || b.deleted_at) return false;
    if (breakdownTrends.scope==='assets') return String(b.asset_id)===breakdownTrends.asset;
    const line=lines.get(String(b.line_id));
    if (breakdownTrends.scope==='crown') return /^L[1-7]$/.test(line||'');
    if (breakdownTrends.scope==='litho') return /^F[1-4]$/.test(line||'');
    return true;
  });
}
function btBuckets(range, incidents) {
  const days=(Date.parse(range.to+'T12:00:00Z')-Date.parse(range.from+'T12:00:00Z'))/86400000+1;
  const monthly=breakdownTrends.period==='year'||days>92;
  const buckets=new Map();
  if(monthly){
    for(let key=range.from.slice(0,7);key<=range.to.slice(0,7);){
      buckets.set(key,[]);
      const date=new Date(key+'-01T12:00:00Z');date.setUTCMonth(date.getUTCMonth()+1);key=date.toISOString().slice(0,7);
    }
  }else for(let key=range.from;key<=range.to;key=btShift(key,1))buckets.set(key,[]);
  incidents.forEach(b=>{const key=btDay(b.started_at).slice(0,monthly?7:10);buckets.get(key)?.push(b);});
  return {monthly,items:[...buckets].map(([key,rows])=>({key,rows}))};
}
function btCloseList() { document.getElementById('btIncidentList')?.remove(); }
function btOpenList(rows, label) {
  btCloseList();
  const dialog=document.createElement('dialog');dialog.id='btIncidentList';dialog.className='bt-list-dialog';
  dialog.innerHTML=`<div class="bt-list-head"><div><strong>Breakdowns · ${btEscape(label)}</strong><small>${rows.length} incidents · current status</small></div><button type="button" data-bt-close aria-label="Close breakdown list">×</button></div><div class="bt-list-rows">${rows.slice().sort((a,b)=>new Date(b.started_at)-new Date(a.started_at)).map(b=>`<button type="button" data-bt-incident="${btEscape(b.id)}"><span class="bt-bd">BD-${btEscape(String(b.id).padStart(5,'0'))}</span><strong>${btEscape(b.title||'Untitled breakdown')}</strong><small>${btEscape(b.asset_model)} · ${btEscape(b.asset_serial)} · ${btEscape(btDateLabel(btDay(b.started_at)))} · ${btEscape(b.status)}</small></button>`).join('')}</div>`;
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-bt-close]')){dialog.close();return;}
    const button=event.target.closest('[data-bt-incident]');
    if(button&&typeof openBreakdownDetail==='function'){
      const id=Number(button.dataset.btIncident);dialog.close();
      Promise.resolve(openBreakdownDetail(id)).catch(()=>alert('Unable to open the breakdown. Please try again.'));
    }
  });
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.appendChild(dialog);dialog.showModal();
}
async function loadBreakdownTrends(force = false) {
  if(!document.getElementById('management-widget-breakdown_trends'))return;
  if(breakdownTrends.pending)return breakdownTrends.pending;
  if(breakdownTrends.data&&!force){renderBreakdownTrends();return;}
  breakdownTrends.error='';
  breakdownTrends.pending=(async()=>{
    try{
      const results=await Promise.all(['/breakdowns','/lines','/assets'].map(async url=>{
        const response=await fetch(url,{cache:'no-store'});
        if(!response.ok)throw Error('Request failed');
        const rows=await response.json();if(!Array.isArray(rows))throw Error('Invalid response');return rows;
      }));
      breakdownTrends.data={incidents:results[0],lines:results[1],assets:results[2]};
    }catch(error){breakdownTrends.error='Unable to load breakdown trends. Please retry.';}
    finally{breakdownTrends.pending=null;renderBreakdownTrends();}
  })();
  renderBreakdownTrends();return breakdownTrends.pending;
}
function renderBreakdownTrends() {
  const body=document.getElementById('management-widget-breakdown_trends');
  if(!body)return;
  const card=body.closest('.management-widget');
  card.classList.add('bt-card');card.classList.toggle('bt-expanded',breakdownTrends.expanded);
  body.className='management-widget-body bt-body';
  const own=mgPreference('breakdown_trends');
  Object.assign(breakdownTrends,{period:own.period,scope:own.area,asset:own.asset,from:own.from,to:own.to});
  const range=mgRange('breakdown_trends'),assets=btAssets();
  const segment=(attribute,choices,current)=>choices.map(([value,label])=>`<button type="button" ${attribute}="${value}" aria-pressed="${value===current}">${label}</button>`).join('');
  body.innerHTML='<div class="bt-content" aria-live="polite"></div>';
  const content=body.querySelector('.bt-content');
  if(breakdownTrends.error){content.textContent=breakdownTrends.error;return;}
  if(!breakdownTrends.data){content.textContent='Loading breakdown trends…';return;}
  if(breakdownTrends.scope==='assets'&&!breakdownTrends.asset){content.textContent='Select an asset to view its breakdowns.';return;}
  if(!btValidDay(range.from)||!btValidDay(range.to))return;
  const rows=btSelected(range),closed=rows.filter(b=>String(b.status).toUpperCase()==='CLOSED').length;
  const seconds=rows.reduce((sum,b)=>sum+Math.max(0,Number(b.effective_down_seconds??b.recorded_down_seconds??b.down_seconds)||0),0);
  const {monthly,items}=btBuckets(range,rows),max=Math.max(2,Math.ceil(Math.max(0,...items.map(b=>b.rows.length))/2)*2);
  content.innerHTML=`<div class="bt-context">${btEscape(btDateLabel(range.from))} – ${btEscape(btDateLabel(range.to))}<span>${monthly?'Monthly':'Daily'} view · Greece time</span></div>
    <div class="bt-metrics"><div><strong>${rows.length}</strong><span>Breakdowns</span></div><div><strong>${closed}</strong><span>Closed</span></div><div><strong>${rows.length-closed}</strong><span>Open / In progress</span></div></div>
    <div class="bt-downtime">Effective downtime <strong>${btEscape(btDuration(seconds))}</strong>${breakdownTrends.pending?' · Refreshing…':''}</div>
    <div class="bt-chart-title">${monthly?'Monthly':'Daily'} breakdowns${!rows.length?' · No incidents in this selection':''}</div>
    <div class="bt-chart"><div class="bt-y"><span>${max}</span><span>${Math.floor(max/2)}</span><span>0</span></div><div class="bt-bars">${items.map((bucket,i)=>{
      const label=monthly?new Intl.DateTimeFormat('en-GB',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(bucket.key+'-01T12:00:00Z')):btDateLabel(bucket.key);
      const stride=Math.max(1,Math.ceil(items.length/4));
      const tick=i===0||i===items.length-1||(i%stride===0&&i<items.length-1-stride/2);
      return `<button type="button" class="bt-bar-slot" data-bt-bucket="${i}" ${!bucket.rows.length?'disabled':''} aria-label="${btEscape(label)}: ${bucket.rows.length} breakdowns" title="${btEscape(label)} · ${bucket.rows.length} breakdowns"><span class="bt-bar" style="height:${bucket.rows.length/max*100}%"></span><span class="bt-tick">${tick?btEscape(monthly?label.split(' ')[0]:btDateLabel(bucket.key,true)):''}</span></button>`;
    }).join('')}</div></div><small class="bt-footnote">Started At defines the period · Status is current · Downtime covers the full selected incidents${breakdownTrends.pending?'':' · Use Refresh for latest data'}.</small>`;
  content.querySelectorAll('[data-bt-bucket]').forEach(button=>button.onclick=()=>{
    const bucket=items[Number(button.dataset.btBucket)];btOpenList(bucket.rows,bucket.key);
  });
}
function btRangeForDefault(){const today=btDay();return{from:btShift(today,-29),to:today};}

/* Each widget owns its preferences, result and request generation. */
const MG_FILTER_STORAGE='astir_management_widget_filters_v1';
let mgSaved={};
try { const stored=JSON.parse(localStorage.getItem(MG_FILTER_STORAGE)||'{}');if(stored&&typeof stored==='object'&&!Array.isArray(stored))mgSaved=stored; } catch {}
const mgPreferences={},mgResults={},mgRequests={},mgMessages={},mgExpanded=new Set(),mgFetchCache=new Map();
function mgOptions(key){
  return key==='maintenance_workload_forecast'?[['week','This Week'],['month','This Month'],['next30','Next 30 Days'],['custom','Custom']]:[['week','This Week'],['month','This Month'],['last30','Last 30 Days'],['custom','Custom']];
}
function mgPreference(key){
  if(mgPreferences[key])return mgPreferences[key];
  const raw=mgSaved[key]||{},allowed=mgOptions(key).map(([v])=>v);
  const pref={period:allowed.includes(raw.period)?raw.period:(key==='breakdown_trends'?'last30':'month'),area:['all','crown','litho',...(key==='breakdown_trends'?['assets']:[])].includes(raw.area)?raw.area:'all',asset:String(raw.asset||''),from:raw.from||'',to:raw.to||''};
  if(pref.period==='custom'&&(!btValidDay(pref.from)||!btValidDay(pref.to)||pref.from>pref.to))pref.period='month';
  mgPreferences[key]=pref;return pref;
}
function mgSave(){try{localStorage.setItem(MG_FILTER_STORAGE,JSON.stringify(mgPreferences));}catch{}}
function mgDayStart(day){
  // Midnight in Greece is unambiguous. Offset is determined from Athens itself.
  for(const offset of ['+02:00','+03:00']){
    const date=new Date(day+'T00:00:00'+offset);
    const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',hour:'2-digit',hourCycle:'h23'}).format(date);
    if(btDay(date)===day&&hour==='00')return date;
  }
  throw Error('Invalid Athens date');
}
function mgRange(key,today=btDay()){
  const pref=mgPreference(key);let from,to;
  if(pref.period==='custom'){from=pref.from;to=pref.to;}
  else if(pref.period==='week'){
    const dow=new Date(today+'T12:00:00Z').getUTCDay();from=btShift(today,-(dow===0?6:dow-1));
    to=key==='maintenance_workload_forecast'?btShift(from,6):today;
  }else if(pref.period==='last30'){from=btShift(today,-29);to=today;}
  else if(pref.period==='next30'){from=today;to=btShift(today,29);}
  else{from=today.slice(0,7)+'-01';if(key==='maintenance_workload_forecast'){const end=new Date(today.slice(0,7)+'-01T12:00:00Z');end.setUTCMonth(end.getUTCMonth()+1);to=btShift(end.toISOString().slice(0,10),-1);}else to=today;}
  if(key==='maintenance_workload_forecast'&&from<today)from=today;
  if(!btValidDay(from)||!btValidDay(to)||from>to)throw Error('Choose a valid period.');
  return {from,to,fromISO:mgDayStart(from).toISOString(),toISO:new Date(mgDayStart(btShift(to,1)).getTime()-1).toISOString()};
}
function mgBody(key){return document.getElementById(key==='foreman_tickets'?'managementForemanTicketsBody':'management-widget-'+key);}
function mgData(key){return mgResults[key]??null;}
function mgCaption(key){
  const p=mgPreference(key);if(key==='backlog_health')return 'Current backlog · '+p.area.toUpperCase();
  try{const r=mgRange(key);return btDateLabel(r.from)+' – '+btDateLabel(r.to)+' · '+p.area.toUpperCase();}catch{return 'Choose a period';}
}
function mgPaint(key){
  const renderers={maintenance_mix:renderManagementMaintenanceMix,schedule_delivery:renderManagementScheduleDelivery,reliability:renderManagementReliability,backlog_health:renderManagementBacklogHealth,maintenance_effort:renderManagementMaintenanceEffort,maintenance_workload_forecast:renderManagementWorkloadForecast,foreman_tickets:renderManagementForemanTickets,breakdown_trends:renderBreakdownTrends,downtime_by_line:()=>mgRenderRanking('downtime_by_line'),top_assets_downtime:()=>mgRenderRanking('top_assets_downtime')};
  if(!mgBody(key))return;
  if(mgMessages[key]){const body=mgBody(key);body.className='management-widget-body mg-message';body.textContent=mgMessages[key];}
  else if(key==='schedule_delivery'&&!mgExpanded.has(key))mgCompactDelivery();
  else renderers[key]?.();
  const card=mgBody(key)?.closest('.management-widget');
  const caption=card?.querySelector('.mg-card-scope');if(caption)caption.textContent=mgCaption(key);
}
function mgAttach(card,key){
  if(card.querySelector('.mg-card-controls'))return;
  card.classList.add('mg-uniform');
  const header=card.querySelector('.management-widget-header'),title=card.querySelector('.management-widget-title');
  const controls=document.createElement('div');controls.className='mg-card-controls';
  const p=mgPreference(key);
  controls.innerHTML=`${key==='backlog_health'?'<span class="mg-current">Current backlog</span>':`<label class="mg-filter-label"><span class="mg-sr">Period</span><select data-mg-period aria-label="${btEscape(title?.textContent||key)} period">${mgOptions(key).map(([v,label])=>`<option value="${v}" ${p.period===v?'selected':''}>${label}</option>`).join('')}</select></label>`}<label class="mg-filter-label"><span class="mg-sr">Area</span><select data-mg-area aria-label="${btEscape(title?.textContent||key)} area">${['all','crown','litho',...(key==='breakdown_trends'?['assets']:[])].map(v=>`<option value="${v}" ${p.area===v?'selected':''}>${v.toUpperCase()}</option>`).join('')}</select></label><span class="mg-card-scope"></span>`;
  header.after(controls);
  const menu=document.createElement('details');menu.className='mg-card-menu';
  menu.innerHTML='<summary aria-label="Widget actions">⋮</summary><div><button type="button" data-mg-expand>Expand</button><button type="button" data-mg-refresh>Refresh</button><button type="button" data-mg-remove>Remove</button></div>';
  header.querySelector('.management-widget-remove-btn')?.remove();header.appendChild(menu);
  const custom=document.createElement('form');custom.className='mg-card-custom';custom.hidden=p.period!=='custom'||key==='backlog_health';
  custom.innerHTML=`<label>From<input type="date" name="from" required value="${btEscape(p.from)}"></label><label>To<input type="date" name="to" required value="${btEscape(p.to)}"></label><button type="submit">Apply</button><small role="alert"></small>`;controls.after(custom);
  const asset=document.createElement('select');asset.className='mg-card-asset';asset.setAttribute('aria-label','Select breakdown asset');asset.hidden=key!=='breakdown_trends'||p.area!=='assets';custom.after(asset);
  controls.onchange=event=>{
    if(event.target.matches('[data-mg-period]')){
      const period=event.target.value;
      if(period==='custom'){custom.hidden=false;if(!custom.elements.from.value){const r=mgRange(key);custom.elements.from.value=r.from;custom.elements.to.value=r.to;}return;}
      p.period=period;custom.hidden=true;
    }else if(event.target.matches('[data-mg-area]')){p.area=event.target.value;asset.hidden=key!=='breakdown_trends'||p.area!=='assets';}
    else return;
    mgSave();mgLoad(key);
  };
  custom.onsubmit=event=>{
    event.preventDefault();const from=custom.elements.from.value,to=custom.elements.to.value,today=btDay(),forecast=key==='maintenance_workload_forecast';
    const days=(Date.parse(to)-Date.parse(from))/86400000;
    if(!btValidDay(from)||!btValidDay(to)||from>to||days>1826||(!forecast&&to>today)||(forecast&&(from<today||days>365))){custom.querySelector('small').textContent=forecast?'Choose today or future dates, up to 366 days.':'Choose a valid period up to 5 years, ending today or earlier.';return;}
    custom.querySelector('small').textContent='';p.period='custom';p.from=from;p.to=to;mgSave();mgLoad(key);
  };
  asset.onchange=()=>{p.asset=asset.value;mgSave();mgLoad(key);};
  const toggle=()=>{const expanded=!mgExpanded.has(key);expanded?mgExpanded.add(key):mgExpanded.delete(key);card.classList.toggle('mg-expanded',expanded);menu.querySelector('[data-mg-expand]').textContent=expanded?'Collapse':'Expand';menu.open=false;mgPaint(key);};
  if(mgExpanded.has(key)){mgExpanded.delete(key);toggle();}
  menu.onclick=event=>{if(event.target.closest('[data-mg-expand]'))toggle();else if(event.target.closest('[data-mg-refresh]')){menu.open=false;mgLoad(key,true);}else if(event.target.closest('[data-mg-remove]'))removeManagementWidget(key);};
  controls.ondragstart=custom.ondragstart=asset.ondragstart=menu.ondragstart=event=>event.preventDefault();
}
function mgAssetOptions(){
  const body=mgBody('breakdown_trends'),select=body?.closest('.management-widget').querySelector('.mg-card-asset');if(!select)return;
  const p=mgPreference('breakdown_trends');select.innerHTML='<option value="">Select asset…</option>'+btAssets().map(a=>`<option value="${btEscape(a.id)}" ${String(a.id)===p.asset?'selected':''}>${btEscape(btAssetLabel(a))}</option>`).join('');
}
function mgMountVisible(){
  managementVisibleWidgets.forEach(key=>{const card=mgBody(key)?.closest('.management-widget');if(card)mgAttach(card,key);mgPaint(key);mgLoad(key);});
}
async function mgJSON(url,force=false){
  const cached=mgFetchCache.get(url);
  if(cached&&(cached.pending||(!force&&cached.until>Date.now())))return cached.promise;
  const entry={pending:true,until:Date.now()+85000};
  entry.promise=(async()=>{const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw Error('Request failed');return response.json();})().catch(error=>{mgFetchCache.delete(url);throw error;}).finally(()=>{entry.pending=false;});
  mgFetchCache.set(url,entry);if(mgFetchCache.size>60)for(const[k,v]of mgFetchCache)if(!v.pending&&k!==url)mgFetchCache.delete(k);
  return entry.promise;
}
async function mgLoadSources(force){
  const [incidents,lines,assets]=await Promise.all(['/breakdowns','/lines','/assets'].map(url=>mgJSON(url,force)));
  if(![incidents,lines,assets].every(Array.isArray))throw Error('Invalid breakdown data');return{incidents,lines,assets};
}
async function mgLoad(key,force=false){
  if(!mgBody(key))return;
  const request=(mgRequests[key]||0)+1;mgRequests[key]=request;
  const p={...mgPreference(key)};
  mgMessages[key]=force&&(mgResults[key]||key==='breakdown_trends'&&breakdownTrends.data)?'':'Loading…';mgPaint(key);
  try{
    const range=mgRange(key);
    let result;
    if(['breakdown_trends','downtime_by_line','top_assets_downtime'].includes(key))result=await mgLoadSources(force);
    else{
      const params=new URLSearchParams({from:range.fromISO,to:range.toISO,area:p.area,...(key==='maintenance_workload_forecast'?{forecast_range:'selected'}:{})});
      const response=await mgJSON('/management-dashboard?'+params,force);
      if(!response||!response[key]||typeof response[key]!=='object')throw Error('Invalid widget response');result=response[key];
    }
    if(mgRequests[key]!==request||!mgBody(key))return;
    mgResults[key]=result;mgMessages[key]='';
    if(key==='breakdown_trends'){breakdownTrends.data=result;breakdownTrends.error='';mgAssetOptions();}
    mgPaint(key);
  }catch(error){if(mgRequests[key]!==request||!mgBody(key))return;mgMessages[key]='Unable to load this widget. Use ⋮ → Refresh to retry.';mgPaint(key);}
}
function mgCompactDelivery(){
  const body=mgBody('schedule_delivery'),data=mgData('schedule_delivery');if(!body)return;
  body.className='management-widget-body';if(!data){body.textContent='Loading…';return;}
  const total=data.total||{},count=key=>Math.max(0,Number(total[key])||0),rate=Math.max(0,Math.min(100,Number(total.fulfillmentRate)||0));
  body.innerHTML=`<div class="mg-delivery-rate"><strong>${Math.round(rate)}%</strong><span>Schedule fulfilment</span><div><i style="width:${rate}%"></i></div></div><div class="mg-delivery-counts"><div><strong>${count('scheduledDue')}</strong><span>Scheduled</span></div><div><strong>${count('fulfilled')}</strong><span>Fulfilled</span></div><div><strong>${count('outstanding')}</strong><span>Outstanding</span></div></div><div class="mg-delivery-row"><span>Backlog recovered</span><strong>${count('backlogRecovered')}</strong></div><div class="mg-delivery-row"><span>Total delivered</span><strong>${count('totalDelivered')}</strong></div><div class="mg-delivery-row"><span>Preventive / Planned delivered</span><strong>${Number(data.preventive?.totalDelivered)||0} / ${Number(data.planned?.totalDelivered)||0}</strong></div><small class="mg-ranking-note">Expand for the full delivery breakdown.</small>`;
}
function mgRenderRanking(key){
  const body=mgBody(key),data=mgData(key);if(!body)return;
  body.className='management-widget-body';if(!data){body.textContent='Loading…';return;}
  const p=mgPreference(key),r=mgRange(key),lines=new Map(data.lines.map(l=>[String(l.id),l])),assets=new Map(data.assets.map(a=>[String(a.id),a])),groups=new Map();
  data.incidents.forEach(b=>{
    const day=btDay(b.started_at),line=lines.get(String(b.line_id)),code=String(line?.code||'').trim().toUpperCase();
    if(!day||day<r.from||day>r.to||b.deleted_at||(p.area==='crown'&&!/^L[1-7]$/.test(code))||(p.area==='litho'&&!/^F[1-4]$/.test(code)))return;
    const id=key==='downtime_by_line'?String(b.line_id):String(b.asset_id);
    const a=assets.get(String(b.asset_id));const label=key==='downtime_by_line'?(code||line?.name||'Unknown line'):[a?.description,b.asset_model,b.asset_serial?'SN '+b.asset_serial:''].filter(Boolean).join(' · ');
    const group=groups.get(id)||{label,seconds:0,count:0};group.count++;group.seconds+=Math.max(0,Number(b.effective_down_seconds??b.recorded_down_seconds??b.down_seconds)||0);groups.set(id,group);
  });
  const rows=[...groups.values()].sort((a,b)=>b.seconds-a.seconds).slice(0,10),max=Math.max(1,...rows.map(row=>row.seconds));
  body.innerHTML=rows.length?'<div class="mg-ranking">'+rows.map(row=>`<div><div><strong>${btEscape(row.label)}</strong><span>${btEscape(btDuration(row.seconds))} · ${row.count} BD</span></div><i style="width:${row.seconds/max*100}%"></i></div>`).join('')+'</div><small class="mg-ranking-note">BDs started in the selected period · Full effective incident downtime.</small>':'No breakdowns in this period and area.';
}

  /* =====================
     INIT
  ===================== */

    renderManagementWidgets();
    loadManagementDashboardData();
    

  /* =====================
     TEMPORARY GLOBAL ACCESS
     Useful during development
  ===================== */

  window.managementDashboardState =
    managementState;

})();