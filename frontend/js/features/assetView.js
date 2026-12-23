/* =====================================================
   BUILD ASSET VIEW DATA
   -----------------------------------------------------
   Rebuilds the asset-scoped datasets used by Asset View.

   Updates:
   - state.assetAllTasks
   - state.assetActiveTasks
   - state.assetHistoryTasks

   Source:
   - state.tasksData
   - state.executionsData
===================================================== */

function buildAssetViewData(serial) {

  if (!serial) {
    return;
  }

  const serialKey =
    String(serial).trim();

  const tasks =
    Array.isArray(state.tasksData)
      ? state.tasksData
      : [];

  const executions =
    Array.isArray(state.executionsData)
      ? state.executionsData
      : [];


  // =====================
  // ALL TASKS FOR ASSET
  // =====================

  state.assetAllTasks =
    tasks.filter(t =>
      String(t.serial_number || "").trim() === serialKey
    );


  // =====================
  // ACTIVE TASKS
  // =====================

  state.assetActiveTasks =
    state.assetAllTasks.filter(t =>
      t.status === "Planned" ||
      t.status === "Overdue"
    );


  // =====================
  // EXECUTION HISTORY
  // =====================

  state.assetHistoryTasks =
    executions.filter(e =>
      String(e.serial_number || "").trim() === serialKey
    );
}

/* =====================
   OPEN ASSET VIEW BY SERIAL
   -----------------------------------------------------
   Main entry point for opening the Asset View modal.
===================== */

async function openAssetViewBySerial(serial, initialTab = "active") {
  try {
    console.group("ASSET VIEW DEBUG");

    // reset state
    state.assetAllTasks = [];
    state.assetActiveTasks = [];
    state.assetHistoryTasks = [];
    state.currentAssetSerial = serial;
    state.assetHistoryTypeFilter = "all";   // 🔥 IMPORTANT

    if (!serial) {
      alert("Missing serial number");
      console.groupEnd();
      return;
    }

    serial = String(serial).trim();
    state.currentAssetSerial = serial;

    const overlay = document.getElementById("assetViewOverlay");
    if (!overlay) {
      alert("Asset modal not found");
      console.groupEnd();
      return;
    }

    if (!Array.isArray(state.tasksData)) {
      alert("tasksData not ready");
      console.groupEnd();
      return;
    }

    // =====================
    // Refresh the source data on entry, including changes by other users.
    const user = workspaceRefresh.session();
    const current = () => user && workspaceRefresh.session() === user && state.currentAssetSerial === serial;
    const [allBreakdowns] = await Promise.all([
      workspaceRefresh.readArray(API + "/breakdowns"),
      workspaceRefresh.snapshot(["tasks", "executions"], undefined, current)
        .catch(error => console.warn("Using cached asset data", error))
    ]);
    if (!current()) return;
    buildAssetViewData(serial);
    updateAssetHistoryLegendCounts(state.assetHistoryTasks);

    const currentAsset =
      Array.isArray(state.assetsData)
        ? state.assetsData.find(a =>
            String(a.serial_number || "").trim() === serial
          )
        : null;

    // ============================================================
    // NEW OVERVIEW — ASSET INFORMATION
    //
    // Γεμίζει τα νέα στοιχεία του Overview.
    // Δεν αλλάζει την υπάρχουσα Asset View λειτουργία.
    // ============================================================

    if (
      currentAsset &&
      typeof populateAssetOverviewHeader === "function"
    ) {
      populateAssetOverviewHeader(currentAsset);
    }

    // ============================================================
    // NEW OVERVIEW — ASSET PHOTO
    //
    // Δείχνει φωτογραφία αν υπάρχει.
    // Διαφορετικά κρατά το placeholder.
    // ============================================================

    if (
      currentAsset &&
      typeof renderAssetOverviewPhoto === "function"
    ) {
      renderAssetOverviewPhoto(currentAsset);
    }

    // ============================================================
    // NEW OVERVIEW — ACTION BUTTONS
    //
    // Συνδέει το νέο Add Task button
    // με την υπάρχουσα openAddTaskForAsset().
    // ============================================================

    if (
      currentAsset &&
      typeof bindAssetOverviewActions === "function"
    ) {
      bindAssetOverviewActions(currentAsset);
    }

    const assetBreakdowns =
      Array.isArray(allBreakdowns) && currentAsset
        ? allBreakdowns.filter(b =>
            Number(b.asset_id) ===
            Number(currentAsset.id)
          )
        : [];
      state.assetBreakdowns = assetBreakdowns;
      renderAssetBreakdowns();

    if (
      state.assetAllTasks.length === 0 &&
      state.assetHistoryTasks.length === 0 &&
      !currentAsset
    ) {
      alert("No records found for this asset");
      console.groupEnd();
      return;
    }

    // =====================
    // HEADER + KPIs
    // =====================
    const ref =
      state.assetAllTasks[0] || state.assetHistoryTasks[0] || { machine_name: currentAsset?.model || currentAsset?.name, line_code: currentAsset?.line_code || currentAsset?.line_name };

    renderAssetViewHeader({
      machine_name: ref.machine_name || ref.machine || "-",
      serial_number: serial,
      line_code: ref.line_code || ref.line || "-"
    });

    // ============================================================
    // EXISTING KPI RENDER
    // ============================================================

    renderAssetKpis(
      state.assetAllTasks,
      state.assetHistoryTasks
    );


    // ============================================================
    // NEW OVERVIEW DETAILS
    //
    // Γεμίζει τα νέα Overview cards από τα datasets
    // που έχουν ήδη δημιουργηθεί για το συγκεκριμένο Asset.
    // ============================================================

    if (
      typeof renderAssetOverviewDetails === "function"
    ) {
      renderAssetOverviewDetails();
    }

    // ============================================================
    // ASSET MAINTENANCE TIMELINE
    //
    // Γεμίζει το Timeline με:
    // - Overdue tasks
    // - Upcoming tasks των επόμενων 30 ημερών
    // ============================================================

    if (
      typeof renderAssetMaintenanceTimeline === "function"
    ) {
      renderAssetMaintenanceTimeline();
    }

    // ============================================================
    // EXISTING MTTR
    // ============================================================

    renderAssetMttrKpis(
      state.currentAssetSerial
    );

    // 🖨 PRINT PREVENTIVE PLAN BUTTON
    const printBtn = document.getElementById("printAssetPreventiveBtn");
    if (printBtn) {
      const hasPreventive = state.assetAllTasks.some(
        t =>
          isPreventive(t) &&
          t.deleted_at == null
      );

      printBtn.style.display = hasPreventive ? "inline-flex" : "none";
    }

    bindAssetTabs();

    overlay.style.display = "flex";
    overlay.style.pointerEvents = "auto";

    activateAssetTab(initialTab === "overview" && assetRegister?.modern ? "overview" : "active");

    renderAssetMtbf(state.currentAssetSerial);

    renderAssetDown30Days();

  } catch (err) {
    console.error("💥 openAssetViewBySerial crashed:", err);
    alert("Asset view error (see console).");
  }
}

/* =====================
   HIGHLIGHT ASSET TASK SEARCH
===================== */

function highlightAssetTaskSearch(value) {

  const text =
    String(value ?? "");

  const query =
    String(state.assetTaskSearchQuery || "")
      .trim();

  if (!query) {
    return text;
  }

  const escapedQuery =
    query.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

  const regex =
    new RegExp(`(${escapedQuery})`, "gi");

  return text.replace(
    regex,
    `<mark class="asset-task-search-highlight">$1</mark>`
  );
}

/* =====================
   HIGHLIGHT ASSET HISTORY SEARCH
===================== */

function highlightAssetHistorySearch(value) {

  const text =
    String(value ?? "");

  const query =
    String(state.assetHistorySearchQuery || "")
      .trim();

  if (!query) {
    return text;
  }

  const escapedQuery =
    query.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

  const regex =
    new RegExp(`(${escapedQuery})`, "gi");

  return text.replace(
    regex,
    `<mark class="asset-history-search-highlight">$1</mark>`
  );
}

// =====================
// ASSET ACTIVE TASKS TABLE – BULLETPROOF + MULTISELECT
// =====================
// Display-only relative label; use the same calendar-day comparison as getDueState.
function assetActiveDueDescription(task) {
  if (!task.due_date) return "";
  const due = new Date(task.due_date), today = new Date();
  if (!Number.isFinite(due.getTime())) return "";
  due.setHours(0,0,0,0); today.setHours(0,0,0,0);
  const days = diffDays(today,due), count = Math.abs(days);
  if (days === 0) return "Today";
  if (days < 0) return count + (count === 1 ? " day overdue" : " days overdue");
  return "In " + days + (days === 1 ? " day" : " days");
}

function renderAssetTasksTable(tasks) {
  const tasksWrap = document.querySelector(".asset-tasks-table");
  const historyWrap = document.querySelector(".asset-history-table");
  const tbody = document.querySelector("#assetTasksTable tbody");

  if (!tasksWrap || !tbody) return;

  // ✅ Toggle tables
  tasksWrap.style.display = "block";
  if (historyWrap) historyWrap.style.display = "none";

  tbody.innerHTML = "";

  // Reset bulk selection on render
  state.assetSelectedTaskIds.clear();
  updateAssetBulkActionsBar();

  // =====================
  // SOURCE TASKS
  // =====================
  const sourceTasks =
    Array.isArray(tasks) ? tasks : [];

  if (sourceTasks.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="empty">No active tasks</td>
      </tr>
    `;

    tasksWrap.offsetHeight;
    tbody.offsetHeight;
    return;
  }

  // =====================
  // FREE TEXT FILTER
  // =====================
  const filteredTasks =
    getFilteredAssetActiveTasks(sourceTasks);

  if (filteredTasks.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="empty">
          No matching active tasks
        </td>
      </tr>
    `;

    tasksWrap.offsetHeight;
    tbody.offsetHeight;
    return;
  }

  // =====================
  // SORT
  // Due date ASC → Section ASC
  // =====================
  const groupedTasks =
    [...filteredTasks].sort((a, b) => {

      const dueCompare =
        new Date(a.due_date || "9999-12-31") -
        new Date(b.due_date || "9999-12-31");

      if (dueCompare !== 0) {
        return dueCompare;
      }

      return (a.section || "")
        .localeCompare(b.section || "");
    });

/* =====================
   RENDER ROWS
===================== */

groupedTasks.forEach(t => {

  const tr =
    document.createElement("tr");
  if (t.preventive_package_visit_id) {
    tr.dataset.preventiveVisitId = String(t.preventive_package_visit_id);
    tr.dataset.preventiveTaskOrder = String(t.preventive_package_task_order || 0);
  }


  tr.classList.add(
    "clickable"
  );


  const dur =
    t.duration_min != null
      ? formatDuration(
          t.duration_min
        )
      : "—";


  /* =====================
     SCHEDULED MAINTENANCE

     An SM Task remains a normal Planned Task.

     scheduled_maintenance_id identifies the
     parent Scheduled Maintenance incident.
  ===================== */

  const smId =
    Number(
      t.scheduled_maintenance_id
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

     stopPropagation prevents the Asset Task row
     from opening at the same time.
  ===================== */

  const smReferenceHtml =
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
     MAINTENANCE REPORT SOURCE

     If this Task was created from a Maintenance Report,
     prepare a clickable MR-xxxxx source badge.

     Clicking the badge opens the shared
     Maintenance Report Detail modal.

     Normal Tasks return an empty string.
  ===================== */

  const maintenanceReportReferenceHtml =
    t.maintenance_report_code &&
    Number(
      t.maintenance_report_id
    ) > 0
      ? `
          <span
            class="task-mr-source-badge clickable-incident-reference"
            title="Open Maintenance Report ${t.maintenance_report_code}"
            onclick="
              event.stopPropagation();
              openMaintenanceReportDetail(
                ${Number(t.maintenance_report_id)}
              );
            "
          >
            ${t.maintenance_report_code}
          </span>
        `
      : "";


  /* =====================
     PREVENTIVE ATTACHMENT BADGE

     Uses the lightweight flag returned
     by GET /tasks.

     No extra fetch is required.
  ===================== */

  const preventiveAttachmentBadgeHtml =
    t.has_preventive_attachments === true
      ? `
          <span
            class="task-attachment-indicator"
            title="Preventive attachment available"
          >
            📎
          </span>
        `
      : "";


  /* =====================
     STATUS
     TYPE + DUE STATE
  ===================== */

  const isPreventivePackTask = Boolean(t.preventive_package_visit_id);
  const taskType = isPreventivePackTask
    ? { label: "Preventive Pack", className: "preventive" }
    : getTaskTypeMeta(t);

  if (isPreventivePackTask) {
    tr.classList.add("task-preventive");
  }


  const dueState =
    getDueState(t);
  tr.classList.add("asset-task-due-" + dueState);


  const dueLabel =
    getDueStateLabel(
      dueState
    );


  /* =====================
     CHECKBOX CELL
  ===================== */

  const checkboxTd =
    document.createElement(
      "td"
    );


  checkboxTd.className =
    "select-cell";


  const checkbox =
    document.createElement(
      "input"
    );


  checkbox.type =
    "checkbox";


  checkbox.className =
    "asset-task-checkbox";


  checkbox.addEventListener(
    "click",
    e => {

      e.stopPropagation();


      if (
        checkbox.checked
      ) {

        state.assetSelectedTaskIds.add(
          t.id
        );

      } else {

        state.assetSelectedTaskIds.delete(
          t.id
        );

      }


      updateAssetBulkActionsBar();

    }
  );


  checkboxTd.appendChild(
    checkbox
  );


  tr.appendChild(
    checkboxTd
  );


  /* =====================
     ROW CONTENT
  ===================== */

  tr.insertAdjacentHTML(
    "beforeend",
    `
    <td class="asset-status ${taskType.className}">
      <span class="status-type">
        ${taskType.label}
      </span>

      ${
        dueLabel
          ? `
            <span class="status-due ${dueState}">
              ${dueLabel}
            </span>
          `
          : ""
      }
    </td>


    <td>
      <div class="asset-task-unit">
        ${highlightAssetTaskSearch(
          t.unit || "-"
        )}
      </div>

      ${
        t.section
          ? `
            <div class="asset-task-section">
              ${highlightAssetTaskSearch(
                t.section
              )}
            </div>
          `
          : ""
      }
    </td>


    <!-- =====================
         TASK DESCRIPTION

         Displays:
         - Task description
         - Preventive attachment badge
         - Notes indicator
         - Maintenance Report source badge
         - Safety / Quality impact badge
    ===================== -->

    <td>

      <!-- =====================
           TASK TEXT
      ===================== -->

      <div class="asset-active-title-line">
        <span class="asset-active-title">
        ${highlightAssetTaskSearch(
          t.task
        )}
        </span>


        <!-- =====================
             PREVENTIVE ATTACHMENT INDICATOR
        ===================== -->

        ${preventiveAttachmentBadgeHtml}


        <!-- =====================
             NOTE INDICATOR
        ===================== -->

        ${
          t.notes
            ? `
              <span
                class="task-note-indicator"
                title="${t.notes}"
              >
                📝
              </span>
            `
            : ""
        }

      </div>


      <!-- =====================
           MAINTENANCE REPORT SOURCE

           MR-xxxxx is clickable and opens
           the shared Maintenance Report Detail.
      ===================== -->

      ${maintenanceReportReferenceHtml}


      <!-- =====================
           SAFETY / QUALITY IMPACT
      ===================== -->

      ${renderImpactBadge(
        t.impact
      )}

    </td>


    <!-- =====================
         TASK TYPE
         + SCHEDULED MAINTENANCE REFERENCE
    ===================== -->

    <td>

      <div>
        ${highlightAssetTaskSearch(
          isPreventivePackTask ? "Preventive Pack" : (t.type || "-")
        )}
      </div>

      ${smReferenceHtml}

    </td>


    <!-- =====================
         DUE DATE
    ===================== -->

    <td>
      <span class="asset-active-due">${formatDate(
        t.due_date
      )}</span>
      <small class="asset-active-relative-due">${assetActiveDueDescription(t)}</small>
    </td>


    <!-- =====================
         DURATION
    ===================== -->

    <td>
      ${dur}
    </td>
    `
  );


  /* =====================
     ROW CLICK → TASK VIEW
  ===================== */

  tr.addEventListener(
    "click",
    () => {

      /* If bulk selection exists,
         do not open Task View */
      if (
        state.assetSelectedTaskIds.size >
        0
      ) {
        return;
      }


      viewTask(
        t.id
      );

    }
  );


  for (const [selector, value] of [[".asset-active-title", t.task], [".asset-task-unit", t.unit], [".asset-task-section", t.section]]) {
    const text = tr.querySelector(selector);
    if (text) text.title = value || "";
  }
  tbody.appendChild(
    tr
  );

});

  groupAssetPreventiveVisits(tbody, groupedTasks);

  // 🔥 force reflow
  tasksWrap.offsetHeight;
  tbody.offsetHeight;
}

//================================
//    ASSET BREAKDOWN TABLE
//================================

function renderAssetBreakdowns() {
  void loadAssetIncidents();
}

// Keep the existing internal "breakdowns" tab key for all existing navigation links.
const assetIncidentsView={assetId:null,rows:[],request:0,loaded:false,kind:'all',status:'all',period:'90',search:'',quick:null,observer:null};
function assetIncidentsCurrentId(){
  const serial=String(state.currentAssetSerial||'').trim();
  return Number((state.assetsData||[]).find(a=>String(a.serial_number||'').trim()===serial)?.id)||null;
}
function assetIncidentsNode(tag,className,text){
  const node=document.createElement(tag);if(className)node.className=className;if(text!=null)node.textContent=text;return node;
}
function assetIncidentsDate(value){
  const date=new Date(value);return value&&Number.isFinite(date.getTime())?date.toLocaleString('en-GB',{timeZone:'Europe/Athens',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
}
function assetIncidentsDuration(value){
  if(value==null||!Number.isFinite(Number(value))||Number(value)<0)return '—';
  const seconds=Math.round(Number(value)),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);
  return hours?hours+' h'+(minutes?' '+minutes+' min':''):minutes?minutes+' min':seconds+' s';
}
function assetIncidentsReset(id){
  Object.assign(assetIncidentsView,{assetId:id,rows:[],loaded:false,kind:'all',status:'all',period:'90',search:'',quick:null});
  document.getElementById('assetIncidentStatus').value='all';document.getElementById('assetIncidentPeriod').value='90';document.getElementById('assetIncidentSearch').value='';
}
function setupAssetIncidents(){
  const panel=document.querySelector('[data-panel="breakdowns"]');if(!panel||panel.dataset.incidentsBound)return;
  panel.dataset.incidentsBound='true';
  panel.querySelectorAll('[data-incident-kind]').forEach(button=>button.onclick=()=>{
    assetIncidentsView.kind=button.dataset.incidentKind;assetIncidentsView.quick=null;renderAssetIncidents();
  });
  panel.querySelectorAll('[data-incident-summary]').forEach(button=>button.onclick=()=>{
    const value=button.dataset.incidentSummary;assetIncidentsView.quick=assetIncidentsView.quick===value?null:value;
    assetIncidentsView.kind='all';assetIncidentsView.status='all';document.getElementById('assetIncidentStatus').value='all';renderAssetIncidents();
  });
  document.getElementById('assetIncidentStatus').onchange=event=>{assetIncidentsView.status=event.target.value;assetIncidentsView.quick=null;renderAssetIncidents();};
  document.getElementById('assetIncidentPeriod').onchange=event=>{assetIncidentsView.period=event.target.value;renderAssetIncidents();};
  document.getElementById('assetIncidentSearch').oninput=event=>{assetIncidentsView.search=event.target.value;renderAssetIncidents();};
  document.getElementById('assetIncidentsRefresh').onclick=()=>{void loadAssetIncidents();};
}
async function loadAssetIncidents({signal, valid} = {}){
  setupAssetIncidents();const id=assetIncidentsCurrentId();if(!id)return;
  if(assetIncidentsView.assetId!==id)assetIncidentsReset(id);
  const request=++assetIncidentsView.request,status=document.getElementById('assetIncidentsStatus');
  if (!valid) status.textContent='Loading incidents…';
  document.getElementById('assetIncidentsRefresh').disabled=true;
  if(!assetIncidentsView.loaded)renderAssetIncidents();
  try{
    const response=await fetch(`${API}/assets/${id}/incidents`,{signal,cache:'no-store'}),data=await response.json();
    if (valid && !valid()) return;
    if(request!==assetIncidentsView.request||assetIncidentsCurrentId()!==id)return;
    if(!response.ok)throw Error(data.error||'Could not load incidents');
    if(Number(data.asset_id)!==id||!Array.isArray(data.incidents))throw Error('Invalid Asset Incidents response');
    assetIncidentsView.rows=data.incidents.filter(row=>Number(row.asset_id)===id&&['BD','SM'].includes(row.kind));assetIncidentsView.loaded=true;
    renderAssetIncidents();status.textContent='Active incidents first · Updated '+assetIncidentsDate(data.updated_at);
  }catch(error){
    if (valid && !valid()) return;
    if(request===assetIncidentsView.request&&assetIncidentsCurrentId()===id){
      status.textContent=error.message+(assetIncidentsView.loaded?' · Previously loaded records shown.':'');
      if(!assetIncidentsView.loaded){document.querySelector('#assetBreakdownsTable tbody').replaceChildren();document.getElementById('assetIncidentsCount').textContent='Use Refresh to retry.';}
    }
  }finally{if(request===assetIncidentsView.request)document.getElementById('assetIncidentsRefresh').disabled=false;}
}
function renderAssetIncidents(){
  const view=assetIncidentsView,body=document.querySelector('#assetBreakdownsTable tbody');if(!body)return;
  const now=Date.now(),cutoff=now-Number(view.period)*86400000,q=view.search.trim().toLocaleLowerCase();
  const closed=row=>String(row.status).toUpperCase()==='CLOSED';
  const upcoming=row=>row.kind==='SM'&&row.status==='PLANNED'&&new Date(row.start_at).getTime()>=now;
  const base=view.rows.filter(row=>{
    const code=row.kind+'-'+String(row.id).padStart(5,'0');
    return (view.period==='all'||!closed(row)||new Date(row.start_at).getTime()>=cutoff)&&(!q||(code+' '+row.title+' '+row.status).toLocaleLowerCase().includes(q));
  });
  document.getElementById('assetIncidentsActiveBD').textContent=view.loaded?base.filter(r=>r.kind==='BD'&&!closed(r)).length:'—';
  document.getElementById('assetIncidentsUpcomingSM').textContent=view.loaded?base.filter(upcoming).length:'—';
  document.getElementById('assetIncidentsRootPending').textContent=view.loaded?base.filter(r=>r.root_cause_pending).length:'—';
  document.querySelectorAll('[data-incident-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.incidentKind===view.kind)));
  document.querySelectorAll('[data-incident-summary]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.incidentSummary===view.quick)));
  const rank=row=>closed(row)?2:row.status==='PLANNED'?1:0;
  const rows=base.filter(row=>{
    if(view.kind!=='all'&&row.kind!==view.kind)return false;
    if(view.quick==='active-bd'&&!(row.kind==='BD'&&!closed(row)))return false;
    if(view.quick==='upcoming-sm'&&!upcoming(row))return false;
    if(view.quick==='root-pending'&&!row.root_cause_pending)return false;
    return view.status==='all'||(view.status==='closed'&&closed(row))||(view.status==='planned'&&row.status==='PLANNED')||(view.status==='active'&&!closed(row)&&row.status!=='PLANNED');
  }).sort((a,b)=>rank(a)-rank(b)||(rank(a)===1?1:-1)*((new Date(a.start_at).getTime()||0)-(new Date(b.start_at).getTime()||0))||Number(b.id)-Number(a.id));
  body.replaceChildren();
  for(const item of rows){
    const row=document.createElement('tr');row.className='asset-incident-row';row.tabIndex=0;
    const code=item.kind+'-'+String(item.id).padStart(5,'0');row.setAttribute('aria-label','Open '+code);
    const reference=assetIncidentsNode('button','asset-incident-reference '+item.kind.toLowerCase(),code);reference.type='button';reference.title='Open '+code;
    row.insertCell().appendChild(reference);
    const title=assetIncidentsNode('div','asset-incident-title',item.title||'—');title.title=item.title||'';const titleCell=row.insertCell();titleCell.appendChild(title);
    if(item.root_cause_pending)titleCell.appendChild(assetIncidentsNode('span','asset-incident-followup','Root cause pending'));
    if(closed(item)&&Number(item.work_open)>0)titleCell.appendChild(assetIncidentsNode('span','asset-incident-followup','Open work · '+item.work_open+' task'+(Number(item.work_open)===1?'':'s')));
    if(Number(item.work_total)===0)titleCell.appendChild(assetIncidentsNode('small','asset-incident-muted','No work recorded'));
    row.insertCell().textContent=assetIncidentsDate(item.start_at);
    row.insertCell().appendChild(assetIncidentsNode('span','asset-incident-state '+(closed(item)?'closed':item.status==='PLANNED'?'planned':'active'),String(item.status||'—').replaceAll('_',' ')));
    row.insertCell().textContent=Number(item.work_total)>0?item.work_done+'/'+item.work_total+' done':'—';
    const time=row.insertCell();let label,note;
    if(item.kind==='BD'&&!closed(item)){
      const started=item.start_at?new Date(item.start_at).getTime():NaN;
      label='Open: '+(Number.isFinite(started)?assetIncidentsDuration(Math.max(0,(now-started)/1000)):'—');note='Elapsed · not verified down';
    }else if(item.kind==='BD'){
      label='Down: '+assetIncidentsDuration(item.down_seconds);note=item.downtime_mode==='VERIFIED'?'Verified':item.downtime_mode==='RECORDED'?'Recorded machine DOWN':'Not recorded';
    }else if(item.status==='PLANNED'){
      label='Est. work: '+assetIncidentsDuration(item.estimated_minutes==null?null:Number(item.estimated_minutes)*60);note=Number(item.estimated_missing)>0?'Estimate incomplete':'';
    }else{
      label='Work: '+assetIncidentsDuration(Number(item.actual_recorded)>0?Number(item.actual_minutes)*60:null);note=Number(item.actual_missing)>0?'Some work times not recorded':Number(item.actual_recorded)>0?'Recorded service time':'Not recorded';
    }
    time.appendChild(assetIncidentsNode('div','asset-incident-time',label));if(note)time.appendChild(assetIncidentsNode('small','asset-incident-muted',note));
    row.insertCell().appendChild(assetIncidentsNode('span','asset-incident-chevron','›'));
    row.onclick=event=>{if(reference.disabled)return;event.stopPropagation();void openAssetIncident(item,reference);};
    row.onkeydown=event=>{if(event.target===row&&(event.key==='Enter'||event.key===' ')){event.preventDefault();void openAssetIncident(item,reference);}};
    body.appendChild(row);
  }
  if(!rows.length){const row=body.insertRow(),cell=row.insertCell();cell.colSpan=7;cell.className='asset-incidents-empty';cell.textContent=view.loaded?'No incidents match these filters.':'Loading incidents…';}
  document.getElementById('assetIncidentsCount').textContent='Showing '+rows.length+' incidents · This asset only'+(view.period==='all'?'':' · Active incidents remain visible outside the selected period');
}
async function openAssetIncident(item,button){
  if(button.disabled)return;const assetId=assetIncidentsCurrentId();button.disabled=true;
  const child=document.getElementById(item.kind==='BD'?'breakdownDetailOverlay':'scheduledMaintenanceDetailOverlay');
  if(assetIncidentsView.observer)assetIncidentsView.observer.disconnect();
  try{
    await (item.kind==='BD'?openBreakdownDetail:openScheduledMaintenanceDetail)(Number(item.id));
    if(child&&getComputedStyle(child).display!=='none'){
      const observer=new MutationObserver(()=>{
        if(getComputedStyle(child).display==='none'){
          observer.disconnect();if(assetIncidentsView.observer===observer)assetIncidentsView.observer=null;
          if(assetIncidentsCurrentId()===assetId&&document.getElementById('assetViewOverlay')?.style.display!=='none')void loadAssetIncidents();
        }
      });assetIncidentsView.observer=observer;observer.observe(child,{attributes:true,attributeFilter:['style','class','hidden']});
    }
  }catch(error){document.getElementById('assetIncidentsStatus').textContent=error.message||'Could not open incident details';}
  finally{button.disabled=false;}
}


/* =========================================================
   REFRESH ASSET VIEW BREAKDOWNS

   Reloads ONLY the Breakdown dataset for the Asset
   currently open in Asset View.

   Does NOT:
   - reload Tasks
   - reload History
   - reload the whole Asset View
   - change the selected Asset View tab
========================================================= */

async function refreshAssetViewBreakdowns() {

  /* =====================
     CURRENT ASSET
  ===================== */

  const serial =
    String(
      state.currentAssetSerial || ""
    ).trim();


  if (!serial) {
    return;
  }


  const currentAsset =
    Array.isArray(state.assetsData)
      ? state.assetsData.find(
          asset =>
            String(
              asset.serial_number || ""
            ).trim() === serial
        )
      : null;


  if (!currentAsset?.id) {
    return;
  }


  /* =====================
     LOAD BREAKDOWNS
  ===================== */

  try {

    const response =
      await fetch(
        `${API}/breakdowns`
      );


    if (!response.ok) {

      throw new Error(
        `Failed to refresh Asset Breakdowns (${response.status})`
      );

    }


    const allBreakdowns =
      await response.json();


    /* =====================
       FILTER CURRENT ASSET
    ===================== */

    state.assetBreakdowns =
      Array.isArray(allBreakdowns)
        ? allBreakdowns.filter(
            breakdown =>
              Number(
                breakdown.asset_id
              ) ===
              Number(
                currentAsset.id
              )
          )
        : [];


    /* =====================
       RENDER TABLE
    ===================== */

    renderAssetBreakdowns();


  } catch (err) {

    console.error(
      "REFRESH ASSET BREAKDOWNS ERROR:",
      err
    );

  }

}

/* =========================================================
   ASSET HISTORY TABLE — TASK EXECUTIONS

   Displays the execution history of the selected Asset.

   RESPONSIBILITIES
   ---------------------------------------------------------
   - Switch between Active Tasks and History.
   - Apply the existing Asset History filters.
   - Sort executions by date DESC, then Section ASC.
   - Display Task, Type, Technician and Notes.
   - Show parent BD / SM reference below the Task Type.
   - Show MR-xxxxx when the Task originated from a
     Maintenance Report.
   - Preserve the exact Task Timeline filter.
   - Open the existing execution detail through View.

   PARENT INCIDENT REFERENCES
   ---------------------------------------------------------
   BD-xxxxx:
     Restoration Task linked to a Breakdown.

   SM-xxxxx:
     Planned Task linked to Scheduled Maintenance.

   SOURCE REFERENCE
   ---------------------------------------------------------
   MR-xxxxx:
     Task originally created from a Maintenance Report.

   References are display-only.
   They do not change Task type, execution or History filters.
========================================================= */

function renderAssetHistoryTable(history) {

  renderAssetHistoryActiveFilter();


  const tasksWrap =
    document.querySelector(
      ".asset-tasks-table"
    );


  const historyWrap =
    document.querySelector(
      ".asset-history-table"
    );


  const tbody =
    document.querySelector(
      "#assetHistoryTable tbody"
    );


  if (
    !historyWrap ||
    !tbody
  ) {

    return;

  }


  /* =====================
     TOGGLE VIEWS
  ===================== */

  if (tasksWrap) {

    tasksWrap.style.display =
      "none";

  }


  historyWrap.style.display =
    "block";


  tbody.innerHTML =
    "";


  const list =
    Array.isArray(history)
      ? history
      : [];


  /* =====================
     EMPTY HISTORY
  ===================== */

  if (
    list.length === 0
  ) {

    tbody.innerHTML = `
      <tr>
        <td
          colspan="6"
          class="empty"
        >
          No history records
        </td>
      </tr>
    `;


    return;

  }


  /* =====================
     APPLY FILTERS
  ===================== */

  const filtered =
    getFilteredAssetHistory(
      list
    );


  if (
    filtered.length === 0
  ) {

    tbody.innerHTML = `
      <tr>
        <td
          colspan="6"
          class="empty"
        >
          No matching history records
        </td>
      </tr>
    `;


    return;

  }


  /* =====================
     SORT

     Date DESC
     →
     Section ASC
  ===================== */

  const sortedHistory =
    [...filtered]
      .sort(
        (a, b) => {

          const dateCompare =
            new Date(
              b.executed_at ||
              "1900-01-01"
            ) -
            new Date(
              a.executed_at ||
              "1900-01-01"
            );


          if (
            dateCompare !== 0
          ) {

            return dateCompare;

          }


          return (
            a.section ||
            ""
          ).localeCompare(
            b.section ||
            ""
          );

        }
      );


  /* =====================
     RENDER ROWS
  ===================== */

  const preventiveVisits = collectPreventiveHistoryVisits(sortedHistory);
  const renderedPreventiveVisits = new Set();
  sortedHistory.forEach(e => {
    const visitKey = preventiveHistoryVisitKey(e);
    if (visitKey) {
      if (!renderedPreventiveVisits.has(visitKey)) {
        tbody.appendChild(createPreventiveHistoryVisitRow(preventiveVisits.get(visitKey), true));
        renderedPreventiveVisits.add(visitKey);
      }
      return;
    }

    const tr =
      document.createElement(
        "tr"
      );


    tr.classList.add(
      "clickable"
    );


    /* =====================
       EXECUTION TYPE
    ===================== */

    const execType =
      getExecutionType(e);


    if (
      execType ===
      "restoration"
    ) {

      tr.classList.add(
        "history-restoration"
      );

    }

    else if (
      execType ===
      "unplanned"
    ) {

      tr.classList.add(
        "history-unplanned"
      );

    }

    else if (
      execType ===
      "preventive"
    ) {

      tr.classList.add(
        "history-preventive"
      );

    }

    else {

      tr.classList.add(
        "history-planned"
      );

    }


    /* =====================
       ROW CONTENT

       BD / SM references appear below
       the Type.

       MR reference appears inside
       the Task cell as source badge.
    ===================== */

    tr.innerHTML = `

      <!-- =====================
           EXECUTION DATE
      ===================== -->

      <td>
        ${formatDate(
          e.executed_at
        )}
      </td>


      <!-- =====================
           TASK
      ===================== -->

      <td class="task-filter">

        <div>
          <span class="asset-history-title">
          ${highlightAssetHistorySearch(
            e.task ||
            "-"
          )}
          </span>

          <!-- =====================
               MAINTENANCE REPORT SOURCE

               Visible only when the executed Task
               originated from a Maintenance Report.
          ===================== -->

          ${
            e.maintenance_report_code &&
            Number(
              e.maintenance_report_id
            ) > 0
              ? `
                <span
                  class="task-mr-source-badge clickable-incident-reference"
                  title="Open Maintenance Report ${e.maintenance_report_code}"
                  onclick="
                    event.stopPropagation();
                    openMaintenanceReportDetail(
                      ${Number(e.maintenance_report_id)}
                    );
                  "
                >
                  ${e.maintenance_report_code}
                </span>
              `
              : ""
          }

          <!-- =====================================================
            ATTACHMENT INDICATOR

            Supports:
            - Generic Task attachments
            - Shared Preventive attachments
          ===================================================== -->

          ${
            (
              Number(
                e.attachment_count || 0
              ) +
              Number(
                e.preventive_attachment_count || 0
              )
            ) > 0
              ? `
                <span
                  class="task-attachment-indicator"
                  title="${
                    Number(
                      e.attachment_count || 0
                    ) +
                    Number(
                      e.preventive_attachment_count || 0
                    )
                  } attachment${
                    (
                      Number(
                        e.attachment_count || 0
                      ) +
                      Number(
                        e.preventive_attachment_count || 0
                      )
                    ) === 1
                      ? ""
                      : "s"
                  }"
                >
                  📎
                </span>
              `
              : ""
          }

        </div>

        <!-- =====================
             SECTION / UNIT
        ===================== -->

        ${
          (
            e.section ||
            e.unit
          )
            ? `
              <small>

                ${highlightAssetHistorySearch(
                  e.section ||
                  ""
                )}

                ${
                  e.section &&
                  e.unit
                    ? " / "
                    : ""
                }

                ${highlightAssetHistorySearch(
                  e.unit ||
                  ""
                )}

              </small>
            `
            : ""
        }


        <!-- =====================
             SAFETY / QUALITY IMPACT
        ===================== -->

        ${renderImpactBadge(
          e.impact
        )}

      </td>


      <!-- =====================
           TYPE + PARENT INCIDENT

           BD → Restoration + BD reference
           SM → Planned + SM reference

           Display-only references.
      ===================== -->

      <td class="asset-history-type-cell">

        <!-- =====================
             TYPE LABEL
        ===================== -->

        <div class="asset-history-type-label">

          ${highlightAssetHistorySearch(
            e.preventive_package_visit_id ? "Preventive Pack" : (e.type || "-")
          )}

        </div>


      <!-- =====================
          BREAKDOWN REFERENCE

          Click opens the existing Breakdown Detail view.
      ===================== -->

      ${
        execType === "restoration" &&
        e.breakdown_id
          ? `
            <div
              class="asset-history-breakdown-ref clickable-incident-reference"
              title="Open Breakdown details"
              onclick="
                event.stopPropagation();
                openBreakdownDetail(${Number(e.breakdown_id)});
              "
            >
              BD-${String(
                e.breakdown_id
              ).padStart(5, "0")}
            </div>
          `
          : ""
      }

      <!-- =====================
          SCHEDULED MAINTENANCE REFERENCE

          Click opens the existing Scheduled Maintenance
          Detail view.
      ===================== -->

      ${
        Number.isInteger(
          Number(
            e.scheduled_maintenance_id
          )
        ) &&
        Number(
          e.scheduled_maintenance_id
        ) > 0
          ? `
            <div
              class="asset-history-sm-ref clickable-incident-reference"
              title="Open Scheduled Maintenance details"
              onclick="
                event.stopPropagation();
                openScheduledMaintenanceDetail(
                  ${Number(e.scheduled_maintenance_id)}
                );
              "
            >
              SM-${String(
                e.scheduled_maintenance_id
              ).padStart(5, "0")}
            </div>
          `
          : ""
      }

      </td>

      <!-- =====================
           TECHNICIAN
      ===================== -->

      <td>

        ${highlightAssetHistorySearch(
          e.executed_by ||
          "-"
        )}

      </td>


      <!-- =====================
           NOTES
      ===================== -->

      <td>

        <span class="asset-history-note">${highlightAssetHistorySearch(
          e.notes ||
          "-"
        )}</span>

      </td>


      <!-- =====================
           ACTIONS
      ===================== -->

      <td>

        <button
          class="btn-secondary btn-sm"
          type="button"
        >
          View
        </button>

      </td>

    `;


    /* =====================
       TASK CLICK
       →
       EXACT TIMELINE FILTER
    ===================== */

    const taskCell =
      tr.querySelector(
        ".task-filter"
      );


    taskCell.onclick =
      ev => {

        ev.stopPropagation();


        const taskKey =
          `${e.task}||${e.section || ""}||${e.unit || ""}`;


        if (
          state.assetHistoryTaskFilter ===
          taskKey
        ) {

          state.assetHistoryTaskFilter =
            null;

        }

        else {

          state.assetHistoryTaskFilter =
            taskKey;


          /* =====================
             EXACT TIMELINE MODE

             Clear free-text search.
          ===================== */

          state.assetHistorySearchQuery =
            "";


          const historySearch =
            document.getElementById(
              "assetHistorySearch"
            );


          if (
            historySearch
          ) {

            historySearch.value =
              "";

          }

        }


        /* =====================
           CLEAR TYPE FILTER

           Exact Task Timeline takes priority.
        ===================== */

        state.assetHistoryTypeFilter =
          "all";


        highlightActiveHistoryLegend();


        renderAssetHistoryTable(
          state.assetHistoryTasks
        );

      };


    /* =====================
       VIEW BUTTON
    ===================== */

    const viewBtn =
      tr.querySelector(
        "button"
      );


    if (
      viewBtn
    ) {

      viewBtn.onclick =
        ev => {

          ev.stopPropagation();


          viewHistoryEntry(
            e.id
          );

        };

    }


    /* =====================
       APPEND ROW
    ===================== */

    const titleText = tr.querySelector(".asset-history-title");
    const noteText = tr.querySelector(".asset-history-note");
    if (titleText) titleText.title = e.task || "";
    if (noteText) noteText.title = e.notes || "";
    appendPreventiveVisitHistoryLink(tr, e);

    tbody.appendChild(
      tr
    );

  });

}

// =====================
// ASSET HISTORY ACTIVE FILTER
// TASK CLICK & LEGEND SYNC
// =====================

function renderAssetHistoryActiveFilter() {

  const box =
    document.getElementById("assetHistoryActiveFilter");

  if (!box) return;

  // =====================
  // TASK FILTER
  // =====================
  if (state.assetHistoryTaskFilter) {

    const [
      task,
      section,
      unit
    ] = String(state.assetHistoryTaskFilter).split("||");

    let context = "";

    if (section || unit) {
      context = `
        <small>
          ${section || ""}
          ${section && unit ? " / " : ""}
          ${unit || ""}
        </small>
      `;
    }

    box.innerHTML = `
      <span>
        Filter:
        <strong>${task || "-"}</strong>
        ${context}
        <button
          id="clearHistoryFilter"
          type="button"
          title="Clear filter"
        >
          ✕
        </button>
      </span>
    `;
  }

  // =====================
  // TYPE FILTER
  // =====================
  else if (state.assetHistoryTypeFilter !== "all") {

    const typeLabels = {
      unplanned: "Breakdown",
      preventive: "Preventive",
      planned: "Planned (Manual)"
    };

    const label =
      typeLabels[state.assetHistoryTypeFilter] ||
      state.assetHistoryTypeFilter;

    box.innerHTML = `
      <span>
        Filter:
        <strong>${label}</strong>
        <button
          id="clearHistoryFilter"
          type="button"
          title="Clear filter"
        >
          ✕
        </button>
      </span>
    `;
  }

  // =====================
  // NO ACTIVE FILTER
  // =====================
  else {
    box.innerHTML = "";
    return;
  }

  // =====================
  // CLEAR FILTER
  // =====================
  document
    .getElementById("clearHistoryFilter")
    ?.addEventListener("click", () => {

      state.assetHistoryTaskFilter = null;
      state.assetHistoryTypeFilter = "all";

      highlightActiveHistoryLegend();

      renderAssetHistoryTable(
        state.assetHistoryTasks
      );
    });
}

/* =====================
   ASSET HISTORY LEGEND ACTIVE STATE (SCOPED)
===================== */

function highlightActiveHistoryLegend() {
  document
    .querySelectorAll(".asset-history-legend .legend-item")
    .forEach(el => {
      el.classList.toggle(
        "active",
        el.dataset.type === state.assetHistoryTypeFilter // ✅ FIX
      );
    });
}

// =====================
// ASSET HISTORY – FREE TEXT SEARCH
// =====================

document
  .getElementById("assetHistorySearch")
  ?.addEventListener("input", e => {

    state.assetHistorySearchQuery =
      e.target.value || "";

    // Free search cancels exact task timeline filter
    state.assetHistoryTaskFilter = null;

    renderAssetHistoryActiveFilter();

    renderAssetHistoryTable(
      Array.isArray(state.assetHistoryTasks)
        ? state.assetHistoryTasks
        : []
    );
  });

// =====================
// CLOSE
// =====================

function closeAssetView() {

  const overlay =
    document.getElementById("assetViewOverlay");

  if (overlay) {
    overlay.style.display = "none";
  }

  // =====================
  // RESET ASSET VIEW STATE
  // =====================

  state.assetAllTasks = [];
  state.assetActiveTasks = [];
  state.assetHistoryTasks = [];
  state.currentAssetSerial = null;
  state.assetBreakdowns = [];

  // =====================
  // RESET SELECTION / FILTERS
  // =====================

  state.assetSelectedTaskIds?.clear?.();

  state.assetHistoryTypeFilter = "all";
  state.assetHistoryTaskFilter = null;

  state.assetTaskSearchQuery = "";
  state.assetHistorySearchQuery = "";

  // =====================
  // RESET SEARCH INPUT
  // =====================

  const searchInput =
    document.getElementById("assetTaskSearch");

  if (searchInput) {
    searchInput.value = "";
  }
  const historySearchInput =
  document.getElementById("assetHistorySearch");

if (historySearchInput) {
  historySearchInput.value = "";
}

  // =====================
  // CLEAR ACTIVE TASK TABLE
  // =====================

  const tbody =
    document.querySelector("#assetTasksTable tbody");

  if (tbody) {
    tbody.innerHTML = "";
  }
}

// =====================
// ASSET BULK ACTION BAR – UI ONLY (STEP 2)
// =====================
function updateAssetBulkActionsBar() {
  const bar = document.getElementById("assetBulkActionsBar");
  const countEl = document.getElementById("assetBulkSelectedCount");

  if (!bar || !countEl) return;

  const count = state.assetSelectedTaskIds.size;

  if (count > 0) {
    countEl.textContent = count;
    bar.style.display = "flex";
  } else {
    bar.style.display = "none";
  }
}

function clearAssetBulkSelection() {
  state.assetSelectedTaskIds.clear();

  document
    .querySelectorAll("#assetTasksTable tbody input[type='checkbox']")
    .forEach(cb => (cb.checked = false));

  updateAssetBulkActionsBar();
}

// =====================
// ASSET BULK ACTIONS – EVENT HANDLERS (STEP 2)
// =====================
document.addEventListener("click", e => {
  if (e.target.id === "assetBulkClearBtn") {
    clearAssetBulkSelection();
  }

  if (e.target.id === "assetBulkDoneBtn") {
    if (state.assetSelectedTaskIds.size === 0) return;
    state.bulkDoneMode = true;
    openBulkDoneModal();
  }
});
 /* =====================
   OPEN CONFIRM DONE MODAL (BULK)
  ===================== */
function openBulkDoneModal() {

  state.pendingTaskId = null;

  // 🔥 ENSURE DROPDOWN IS FILLED
  populateTechnicianDropdown();


  /* =====================
     ACTUAL DURATION
     Hidden in BULK mode.

     Each task will use its own
     Estimated Duration as fallback.
  ===================== */

  const actualDurationGroup =
    getEl("actualDurationGroup");

  if (actualDurationGroup) {
    actualDurationGroup.style.setProperty(
      "display",
      "none",
      "important"
    );
  }

  const actualDurationInput =
    getEl("actualDurationInput");

  if (actualDurationInput) {
    actualDurationInput.value = "";
  }


  /* =====================
     COMPLETION DATE
  ===================== */

  const today =
    new Date()
      .toISOString()
      .split("T")[0];

  const dateInput =
    getEl("completedDateInput");

  if (dateInput) {
    dateInput.value = today;
  }


  /* =====================
     NOTES
  ===================== */

  const notesInput =
    getEl("doneNotesInput");

  if (notesInput) {

    // If only ONE task selected
    // → preload existing task notes
    if (
      state.assetSelectedTaskIds.size === 1
    ) {

      const selectedId =
        [...state.assetSelectedTaskIds][0];

      const task =
        state.tasksData.find(
          t =>
            String(t.id) ===
            String(selectedId)
        );

      notesInput.value =
        task?.notes ||
        task?.note ||
        "";

    }

    // Multiple tasks → keep blank note
    else {
      notesInput.value = "";
    }
  }


  /* =====================
     OPEN MODAL
  ===================== */

  getEl("modalOverlay").style.display =
    "flex";
}
  /* =====================
   COMPLETE BULK TASKS
  ===================== */

async function completeBulkTasks({
  technicianId,
  technicianName,
  completedAt,
  notes
}) {

  /* =====================
     COMMON NOTE WARNING
  ===================== */

  if (
    state.assetSelectedTaskIds.size > 1 &&
    notes
  ) {

    const ok = confirm(
      `You entered a common note while completing ${state.assetSelectedTaskIds.size} tasks.\n\n` +
      `This note will be applied to ALL selected tasks.\n\n` +
      `If any selected task already has notes, they will be replaced.\n\n` +
      `Continue?`
    );

    // User cancelled → keep modal open
    if (!ok) {
      return false;
    }
  }


  /* =====================
     API REQUEST
  ===================== */

  const res = await fetch(
    `${API}/tasks/bulk-done`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        taskIds: [
          ...state.assetSelectedTaskIds
        ],

        technician_id:
          Number(technicianId),

        // Keep legacy field
        completed_by:
          technicianName,

        completed_at:
          completedAt,

        notes
      })
    }
  );


  if (!res.ok) {

    const err =
      await res.json();

    throw new Error(
      err.error ||
      "Bulk complete failed"
    );
  }


  const completedCount =
    state.assetSelectedTaskIds.size;


  /* =====================
     RESET BULK STATE + UI
  ===================== */

  state.bulkDoneMode = false;

  state.assetSelectedTaskIds.clear();


  document
    .querySelectorAll(
      ".asset-task-checkbox"
    )
    .forEach(cb => {
      cb.checked = false;
    });


  const bar =
    getEl("assetBulkActionsBar");

  if (bar) {
    bar.style.display = "none";
  }


  /* =====================
     REFRESH GLOBAL DATA
     Preserved from existing flow
  ===================== */

  await loadTasks();
  await loadHistory();


  if (
    typeof renderAssetsCards === "function"
  ) {
    renderAssetsCards();
  }


  if (state.currentAssetSerial) {

    await openAssetViewBySerial(
      state.currentAssetSerial
    );

    activateAssetTab("active");
  }


  alert(
    `✔ ${completedCount} εργασίες ολοκληρώθηκαν`
  );


  return true;
}

// =====================
// ACTIVATE ASSET TAB (STABLE VERSION)
// =====================

function activateAssetTab(tabName) {
  document.getElementById("assetOverviewFilter")?.remove();

  // ==========================================================
  // BASIC GUARD
  // ==========================================================

  if (!tabName) return;


  // ============================================================
  // ASSET VIEW — LEGACY HEADER VISIBILITY
  //
  // Στο Overview:
  // - κρύβει τον παλιό Asset title
  // - κρύβει την παλιά γραμμή Line / Status
  //
  // Στα υπόλοιπα tabs:
  // - Active Tasks
  // - Breakdowns
  // - History
  //
  // τα επαναφέρει κανονικά.
  //
  // Δεν αφαιρείται κανένα element από το DOM.
  // Αλλάζει μόνο το display.
  // ============================================================

  const isOverview =
    tabName === "overview";


  const assetViewOverlay =
    document.getElementById(
      "assetViewOverlay"
    );


  if (assetViewOverlay) {
    assetViewOverlay.classList.toggle("asset-active-tasks-mode", tabName === "active");
    assetViewOverlay.classList.toggle("asset-history-mode", tabName === "history");
    assetViewOverlay.classList.toggle("asset-incidents-mode", tabName === "breakdowns");

    assetViewOverlay.classList.toggle(
      "overview-mode",
      isOverview
    );

  }


  // ==========================================================
  // OLD ASSET TITLE
  // ==========================================================

  const oldTitle =
    document.getElementById(
      "assetViewTitle"
    );


  if (oldTitle) {

    oldTitle.style.display =
      isOverview
        ? "none"
        : "";

  }


  // ==========================================================
  // OLD LINE / STATUS ROW
  //
  // Τα #assetViewLine και #assetViewStatus βρίσκονται
  // στην υπάρχουσα metadata γραμμή του Asset View.
  //
  // Κρύβουμε ολόκληρο το κοινό parent μόνο στο Overview.
  // ==========================================================

  const oldLine =
    document.getElementById(
      "assetViewLine"
    );


  const oldStatus =
    document.getElementById(
      "assetViewStatus"
    );


  let oldMetaRow = null;


  // Προσπαθούμε πρώτα από το Line.
  if (oldLine) {
    oldMetaRow =
      oldLine.parentElement;
  }


  // Αν για οποιονδήποτε λόγο δεν βρέθηκε,
  // χρησιμοποιούμε το parent του Status.
  if (!oldMetaRow && oldStatus) {
    oldMetaRow =
      oldStatus.parentElement;
  }


  if (oldMetaRow) {

    oldMetaRow.style.display =
      isOverview
        ? "none"
        : "";

  }


  // =====================
  // UI STATE
  // =====================

  document
    .querySelectorAll(".asset-tab")
    .forEach(tab => {

      tab.classList.toggle(
        "active",
        tab.dataset.tab === tabName
      );

    });


  document
    .querySelectorAll(".asset-tab-panel")
    .forEach(panel => {

      panel.style.display =
        panel.dataset.panel === tabName
          ? (["active", "breakdowns", "history"].includes(tabName) ? "flex" : "block")
          : "none";

    });


  // =====================
  // ACTION BUTTON VISIBILITY
  // =====================

  const printBtn =
    document.getElementById(
      "printAssetPreventiveBtn"
    );


  if (printBtn) {

    const hasPreventive =
      Array.isArray(state.assetAllTasks) &&
      state.assetAllTasks.some(
        t =>
          isPreventive(t) &&
          t.deleted_at == null
      );


    printBtn.style.display =
      tabName === "active" &&
      hasPreventive
        ? "inline-flex"
        : "none";

  }


  // =====================
  // ACTIVE TASKS
  // =====================

  if (tabName === "breakdowns") {
    const bulkBar = document.getElementById("assetBulkActionsBar");
    if (bulkBar) bulkBar.style.display = "none";
    void loadAssetIncidents();
    return;
  }

  if (tabName === "active") {

    renderAssetTasksTable(
      Array.isArray(
        state.assetActiveTasks
      )
        ? state.assetActiveTasks
        : []
    );


    return;
  }


  // =====================
  // HISTORY
  // =====================

  if (tabName === "history") {

    // ========================================================
    // RESET HISTORY FILTERS
    // ========================================================

    state.assetHistoryTaskFilter =
      null;

    state.assetHistoryTypeFilter =
      "all";

    state.historyDateFrom =
      null;

    state.historyDateTo =
      null;

    state.assetHistorySearchQuery =
      "";


    // ========================================================
    // RESET HISTORY SEARCH INPUT
    // ========================================================

    const historySearch =
      document.getElementById(
        "assetHistorySearch"
      );


    if (historySearch) {
      historySearch.value = "";
    }


    // ========================================================
    // HISTORY RANGE FILTERS
    // ========================================================

    bindHistoryRangeFilters();


    // ========================================================
    // RENDER HISTORY
    // ========================================================

    renderAssetHistoryTable(
      Array.isArray(
        state.assetHistoryTasks
      )
        ? state.assetHistoryTasks
        : []
    );


    // ========================================================
    // UPDATE HISTORY LEGEND ACTIVE STATE
    // ========================================================

    highlightActiveHistoryLegend();

  }

}

// =====================
// TAB CLICK HANDLER
// Bind only once
// =====================

function bindAssetTabs() {

  const container =
    document.getElementById("assetViewOverlay");

  if (!container) return;

  // Prevent duplicate event listeners
  if (container.dataset.tabsBound === "true") {
    return;
  }

  container.addEventListener("click", e => {

    const tab =
      e.target.closest(".asset-tab");

    if (!tab) return;

    const tabName =
      tab.dataset.tab;

    if (!tabName) return;

    activateAssetTab(tabName);
  });

  container.dataset.tabsBound = "true";
}

/* ============================================================
   ASSET OVERVIEW — RENDER EFFECTIVE PHOTO

   Priority is handled by backend:

   1. ASSET-specific PRIMARY_PHOTO
   2. MODEL PRIMARY_PHOTO
   3. Placeholder

   Uses:
   loadEffectiveAssetPhoto(asset.id)

   DOM:
   - #assetOverviewImage
   - #assetOverviewImageFallback
============================================================ */

async function renderAssetOverviewPhoto(
  asset
) {

  /* =====================
     GET DOM ELEMENTS
  ===================== */

  const imageEl =
    document.getElementById(
      "assetOverviewImage"
    );


  const fallbackEl =
    document.getElementById(
      "assetOverviewImageFallback"
    );


  /*
    If Asset View photo elements do not exist,
    safely stop without affecting the rest
    of the Asset View.
  */

  if (
    !imageEl ||
    !fallbackEl
  ) {

    return;

  }


  /* =====================
     RESET DISPLAY

     Start from placeholder state while
     the photo is being resolved.
  ===================== */

  imageEl.removeAttribute(
    "src"
  );


  imageEl.style.display =
    "none";


  fallbackEl.style.display =
    "";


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

       Backend decides:
       ASSET > MODEL > none
    ======================================================== */

    const photo =
      await loadEffectiveAssetPhoto(
        assetId
      );


    /* =====================
       NO PHOTO
    ===================== */

    if (
      !photo?.hasPhoto ||
      !photo?.url
    ) {

      return;

    }


    /* ========================================================
       SAFETY CHECK

       User may have opened another Asset while the request
       was still loading.

       Do not show Asset A's image inside Asset B's view.
    ======================================================== */

    const currentAsset =
      state.assetsData?.find(
        item =>
          String(
            item.serial_number
          ) ===
          String(
            state.currentAssetSerial
          )
      );


    if (
      Number(
        currentAsset?.id
      ) !== assetId
    ) {

      return;

    }


    /* =====================
       SHOW PHOTO
    ===================== */

    imageEl.src =
      photo.url;


    imageEl.alt =
      `${asset?.model || "Asset"} ${
        asset?.serial_number || ""
      }`.trim();


    /*
      Helpful metadata for debugging / future UI.

      Example:
      data-photo-source="ASSET"
      or
      data-photo-source="MODEL"
    */

    imageEl.dataset.photoSource =
      photo.source || "";


    imageEl.dataset.attachmentId =
      String(
        photo.attachmentId || ""
      );


    /* ========================================================
       IMAGE LOAD SUCCESS

       Only hide placeholder after browser actually
       confirms that the signed R2 image loaded.
    ======================================================== */

    imageEl.onload =
      () => {

        imageEl.style.display =
          "";


        fallbackEl.style.display =
          "none";

      };


    /* ========================================================
       IMAGE LOAD FAILURE

       If signed URL is invalid / expired / unavailable,
       keep the normal placeholder visible.
    ======================================================== */

    imageEl.onerror =
      () => {

        imageEl.style.display =
          "none";


        fallbackEl.style.display =
          "";

      };


  } catch (err) {

    /*
      Photo failure must never prevent
      Asset View from opening.
    */

    console.error(
      "ASSET OVERVIEW PHOTO ERROR:",
      err
    );


    imageEl.style.display =
      "none";


    fallbackEl.style.display =
      "";

  }

}

// ============================================================
// BIND ASSET OVERVIEW ACTIONS
//
// Συνδέει τα common Asset View buttons με τις
// υπάρχουσες λειτουργίες του CMMS.
//
// Buttons:
// - Add Incident
// - Add Task
//
// ΣΗΜΑΝΤΙΚΟ:
// Χρησιμοποιούμε .onclick ώστε κάθε νέο Asset View opening
// να αντικαθιστά το προηγούμενο handler και να μην
// δημιουργούνται duplicate listeners.
// ============================================================

function bindAssetOverviewActions(asset) {

  if (!asset) return;

  // ==========================================================
  // ADD INCIDENT BUTTON
  //
  // Αποθηκεύει προσωρινά το Asset που άνοιξε
  // το Incident flow.
  //
  // Το context χρησιμοποιείται μετά από:
  // - New Breakdown
  // - New Scheduled Maintenance
  //
  // Δεν αλλάζει save logic ή backend.
  // ==========================================================

  const addIncidentBtn =
    document.getElementById(
      "assetOverviewAddIncidentBtn"
    );


  if (addIncidentBtn) {

    addIncidentBtn.onclick = () => {

      // ========================================================
      // STORE CURRENT ASSET CONTEXT
      //
      // Κρατάμε μόνο το ID που χρειάζονται τα Incident forms.
      // ========================================================

      window.assetIncidentContext = {
        assetId:
          Number(asset.id) || null,

        serial:
          asset.serial_number || "",

        model:
          asset.model || "",

        line:
          asset.line || ""
      };


      // ========================================================
      // OPEN EXISTING INCIDENT CHOOSER
      // ========================================================

      if (
        typeof window.openNewIncidentChooser !== "function"
      ) {

        console.error(
          "openNewIncidentChooser() is not available."
        );

        alert(
          "Incident form is not available."
        );

        return;
      }


      window.openNewIncidentChooser();

    };

  }


  // ==========================================================
  // ADD TASK BUTTON
  //
  // Διατηρούμε ακριβώς την υπάρχουσα και δοκιμασμένη
  // Add Task λειτουργία.
  // ==========================================================

  const addTaskBtn =
    document.getElementById(
      "assetOverviewAddTaskBtn"
    );


  if (addTaskBtn) {

    addTaskBtn.onclick = () => {

      openAddTaskForAsset(
        asset.model || "",
        asset.serial_number || "",
        asset.line || ""
      );

    };

  }

}

// ============================================================
// RENDER ASSET OVERVIEW DETAILS
//
// Γεμίζει τα νέα operational στοιχεία του Asset Overview
// χρησιμοποιώντας ΜΟΝΟ δεδομένα που υπάρχουν ήδη:
//
// - state.assetAllTasks
// - state.assetHistoryTasks
// - state.assetBreakdowns
//
// Δεν κάνει κανένα νέο API request.
// Δεν αλλάζει Tasks / History / Breakdowns.
// ============================================================

function renderAssetOverviewDetails() {

  // ==========================================================
  // SAFE DATA SOURCES
  // ==========================================================

  const tasks =
    Array.isArray(state.assetAllTasks)
      ? state.assetAllTasks
      : [];


  const history =
    Array.isArray(state.assetHistoryTasks)
      ? state.assetHistoryTasks
      : [];


  const breakdowns =
    Array.isArray(state.assetBreakdowns)
      ? state.assetBreakdowns
      : [];


  // ==========================================================
  // SMALL SAFE TEXT HELPER
  // ==========================================================

  const setText = (id, value) => {

    const el =
      document.getElementById(id);

    if (el) {
      el.textContent =
        value ?? "—";
    }

  };


  // ==========================================================
  // DATE SAFETY HELPER
  // ==========================================================

  const validDate = value => {

    if (!value) return null;

    const date =
      new Date(value);

    return Number.isNaN(
      date.getTime()
    )
      ? null
      : date;

  };


  // ==========================================================
  // ACTIVE TASKS
  //
  // Κρατάμε μόνο Planned / Overdue tasks.
  // ==========================================================

  const activeTasks =
    tasks.filter(t =>
      t.status === "Planned" ||
      t.status === "Overdue"
    );


  // ==========================================================
  // NEXT PREVENTIVE
  //
  // Πλησιέστερο ενεργό Preventive με valid due_date.
  // ==========================================================

  const nextPreventive =
    activeTasks
      .filter(t =>
        typeof isPreventive === "function" &&
        isPreventive(t) &&
        validDate(t.due_date)
      )
      .sort(
        (a, b) =>
          validDate(a.due_date) -
          validDate(b.due_date)
      )[0] || null;


  const nextPreventiveLabel =
    nextPreventive
      ? formatDate(nextPreventive.due_date)
      : "—";


  // Asset Information
  setText(
    "assetNextPreventive",
    nextPreventiveLabel
  );


  // Planned KPI footer
  setText(
    "assetNextPreventiveKpi",
    nextPreventiveLabel
  );


  // ==========================================================
  // OVERDUE TASKS
  //
  // Βρίσκουμε το παλαιότερο overdue due date.
  // ==========================================================

  const overdueTasks =
    activeTasks
      .filter(t =>
        typeof getDueState === "function" &&
        getDueState(t) === "overdue" &&
        validDate(t.due_date)
      )
      .sort(
        (a, b) =>
          validDate(a.due_date) -
          validDate(b.due_date)
      );


  const oldestOverdue =
    overdueTasks[0] || null;


  let oldestOverdueLabel =
    "—";


  if (oldestOverdue) {

    const dueDate =
      validDate(
        oldestOverdue.due_date
      );


    const now =
      new Date();


    const days =
      Math.max(
        0,
        Math.floor(
          (
            now.getTime() -
            dueDate.getTime()
          ) /
          (
            24 *
            60 *
            60 *
            1000
          )
        )
      );


    oldestOverdueLabel =
      `${days} days · ${formatDate(oldestOverdue.due_date)}`;

  }


  setText(
    "assetOldestOverdue",
    oldestOverdueLabel
  );


  // ==========================================================
  // HISTORY — LATEST EXECUTION
  //
  // state.assetHistoryTasks χρησιμοποιεί executed_at.
  // ==========================================================

  const latestExecution =
    history
      .filter(e =>
        validDate(e.executed_at)
      )
      .sort(
        (a, b) =>
          validDate(b.executed_at) -
          validDate(a.executed_at)
      )[0] || null;


  const lastCompletedLabel =
    latestExecution
      ? formatDate(
          latestExecution.executed_at
        )
      : "—";


  // History KPI footer
  setText(
    "assetLastCompleted",
    lastCompletedLabel
  );


  // Asset Information — Last Service
  setText(
    "assetLastService",
    lastCompletedLabel
  );


  // ==========================================================
  // NEXT MAINTENANCE
  //
  // Πλησιέστερο ενεργό task ανεξαρτήτως τύπου.
  // ==========================================================

  const nextMaintenance =
    activeTasks
      .filter(t =>
        validDate(t.due_date)
      )
      .sort(
        (a, b) =>
          validDate(a.due_date) -
          validDate(b.due_date)
      )[0] || null;


  setText(
    "assetNextMaintenanceTask",
    nextMaintenance?.task ||
    "—"
  );


  setText(
    "assetNextMaintenanceDate",
    nextMaintenance
      ? formatDate(
          nextMaintenance.due_date
        )
      : "—"
  );


  setText(
    "assetNextMaintenanceDuration",
    nextMaintenance &&
    Number.isFinite(
      Number(
        nextMaintenance.duration_min
      )
    )
      ? formatDuration(
          Number(
            nextMaintenance.duration_min
          )
        )
      : "—"
  );


  // ==========================================================
  // LATEST BREAKDOWN
  //
  // state.assetBreakdowns έχει:
  // - started_at
  // - title
  // - effective_down_seconds
  // ==========================================================

  const latestBreakdown =
    breakdowns
      .filter(b =>
        validDate(b.started_at)
      )
      .sort(
        (a, b) =>
          validDate(b.started_at) -
          validDate(a.started_at)
      )[0] || null;


  setText(
    "assetLatestBreakdownTitle",
    latestBreakdown?.title ||
    "—"
  );


  setText(
    "assetLatestBreakdownDate",
    latestBreakdown
      ? formatDate(
          latestBreakdown.started_at
        )
      : "—"
  );


  let latestDowntime =
    "—";


  if (latestBreakdown) {

    const downSeconds =
      Number(
        latestBreakdown.effective_down_seconds
      );


    if (
      Number.isFinite(downSeconds) &&
      downSeconds >= 0
    ) {

      latestDowntime =
        formatDuration(
          Math.round(
            downSeconds / 60
          )
        );

    }

  }


  setText(
    "assetLatestBreakdownDowntime",
    latestDowntime
  );


  // ==========================================================
  // LATEST ACTIVITY
  //
  // Χρησιμοποιούμε την τελευταία πραγματική execution.
  // ==========================================================

  setText(
    "assetLatestActivityTask",
    latestExecution?.task ||
    "—"
  );


  setText(
    "assetLatestActivityTechnician",
    latestExecution?.executed_by ||
    "—"
  );


  setText(
    "assetLatestActivityDate",
    latestExecution
      ? formatDate(
          latestExecution.executed_at
        )
      : "—"
  );


  // ==========================================================
  // HEALTH BADGE
  //
  // Απλή και διαφανής λογική:
  //
  // Overdue > 0  → ATTENTION
  // Overdue = 0  → GOOD
  //
  // Δεν αποτελεί reliability calculation.
  // Είναι μόνο operational status του Overview.
  // ==========================================================

  const healthBadge =
    document.getElementById(
      "assetHealthBadge"
    );


  if (healthBadge) {

    const needsAttention =
      overdueTasks.length > 0;


    healthBadge.textContent =
      needsAttention
        ? "ATTENTION"
        : "GOOD";


    healthBadge.classList.toggle(
      "is-good",
      !needsAttention
    );


    healthBadge.classList.toggle(
      "is-attention",
      needsAttention
    );

  }

}

// ============================================================
// RENDER ASSET MAINTENANCE TIMELINE
//
// Timeline περιεχόμενο:
// - όλα τα ενεργά Overdue tasks
// - όλα τα ενεργά tasks από σήμερα έως +30 ημέρες
//
// Χρησιμοποιεί μόνο:
// - state.assetAllTasks
//
// Δεν κάνει API request.
// Δεν αλλάζει tasks.
// Δεν αλλάζει due dates.
// ============================================================

function renderAssetMaintenanceTimeline() {

  const container =
    document.getElementById(
      "assetMaintenanceTimeline"
    );


  // Αν δεν υπάρχει το Timeline container,
  // δεν κάνουμε τίποτα.
  if (!container) {
    return;
  }


  // ==========================================================
  // SAFE SOURCE
  // ==========================================================

  const tasks =
    Array.isArray(state.assetAllTasks)
      ? state.assetAllTasks
      : [];


  // ==========================================================
  // SMALL HTML ESCAPE HELPER
  //
  // Προστατεύει task / unit text πριν μπει στο innerHTML.
  // ==========================================================

  const escapeTimelineHtml = value => {

    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");

  };


  // ==========================================================
  // DATE HELPER
  // ==========================================================

  const getValidDate = value => {

    if (!value) {
      return null;
    }

    const date =
      new Date(value);

    if (
      Number.isNaN(
        date.getTime()
      )
    ) {
      return null;
    }

    return date;

  };


  // ==========================================================
  // TODAY
  //
  // Μηδενίζουμε ώρα ώστε οι συγκρίσεις να γίνονται
  // σε επίπεδο ημερομηνίας.
  // ==========================================================

  const today =
    new Date();

  today.setHours(
    0,
    0,
    0,
    0
  );


  // ==========================================================
  // END OF 30 DAY WINDOW
  // ==========================================================

  const endDate =
    new Date(today);

  endDate.setDate(
    endDate.getDate() + 30
  );


  // ==========================================================
  // ACTIVE TASKS ONLY
  //
  // Δεν εμφανίζουμε Done ή deleted tasks.
  // ==========================================================

  const activeTasks =
    tasks.filter(t => {

      if (
        t.deleted_at != null
      ) {
        return false;
      }

      return (
        t.status !== "Done" &&
        getValidDate(t.due_date)
      );

    });


  // ==========================================================
  // TIMELINE TASK SELECTION
  //
  // Περιλαμβάνει:
  // 1. Overdue
  // 2. Today → next 30 days
  // ==========================================================

  const timelineTasks =
    activeTasks
      .filter(t => {

        const dueDate =
          getValidDate(
            t.due_date
          );

        if (!dueDate) {
          return false;
        }


        dueDate.setHours(
          0,
          0,
          0,
          0
        );


        const dueState =
          typeof getDueState === "function"
            ? getDueState(t)
            : "";


        // Όλα τα overdue εμφανίζονται.
        if (
          dueState === "overdue"
        ) {
          return true;
        }


        // Upcoming μόνο μέσα στις επόμενες 30 ημέρες.
        return (
          dueDate >= today &&
          dueDate <= endDate
        );

      })
      .sort((a, b) => {

        const dateA =
          getValidDate(
            a.due_date
          );

        const dateB =
          getValidDate(
            b.due_date
          );

        return (
          dateA - dateB
        );

      });


  // ==========================================================
  // EMPTY STATE
  // ==========================================================

  if (
    timelineTasks.length === 0
  ) {

    container.innerHTML = `
      <!-- No maintenance inside the timeline window -->
      <div class="asset-timeline-empty">
        No overdue or upcoming maintenance in the next 30 days.
      </div>
    `;

    syncAssetOverviewTheme();
    return;

  }


  // ==========================================================
  // BUILD TIMELINE
  // ==========================================================

  const itemsHtml =
    timelineTasks
      .map(task => {

        const dueDate =
          getValidDate(
            task.due_date
          );


        dueDate.setHours(
          0,
          0,
          0,
          0
        );


        // ====================================================
        // DAYS DIFFERENCE FROM TODAY
        // ====================================================

        const daysDifference =
          Math.round(
            (
              dueDate.getTime() -
              today.getTime()
            ) /
            (
              24 *
              60 *
              60 *
              1000
            )
          );


        // ====================================================
        // TASK STATE
        // ====================================================

        const isOverdue =
          typeof getDueState === "function" &&
          getDueState(task) === "overdue";


        const preventive =
          typeof isPreventive === "function" &&
          isPreventive(task);


        const plannedManual =
          typeof isPlannedManual === "function" &&
          isPlannedManual(task);


        // ====================================================
        // VISUAL TYPE
        // ====================================================

        let timelineClass =
          "planned";

        let typeLabel =
          "PLANNED";


        if (isOverdue) {

          timelineClass =
            "overdue";

          typeLabel =
            "OVERDUE";

        }
        else if (preventive) {

          timelineClass =
            "preventive";

          typeLabel =
            "PREVENTIVE";

        }
        else if (plannedManual) {

          timelineClass =
            "planned";

          typeLabel =
            "PLANNED";

        }


        // ====================================================
        // RELATIVE DATE LABEL
        // ====================================================

        let relativeLabel =
          "";


        if (daysDifference < 0) {

          const overdueDays =
            Math.abs(
              daysDifference
            );

          relativeLabel =
            `${overdueDays} day${overdueDays === 1 ? "" : "s"} overdue`;

        }
        else if (
          daysDifference === 0
        ) {

          relativeLabel =
            "Today";

        }
        else if (
          daysDifference === 1
        ) {

          relativeLabel =
            "Tomorrow";

        }
        else {

          relativeLabel =
            `In ${daysDifference} days`;

        }


        // ====================================================
        // DURATION
        // ====================================================

        const durationMinutes =
          Number(
            task.duration_min
          );


        const durationLabel =
          Number.isFinite(
            durationMinutes
          ) &&
          durationMinutes > 0
            ? (
                typeof formatDuration === "function"
                  ? formatDuration(
                      durationMinutes
                    )
                  : `${durationMinutes} min`
              )
            : "—";


        // ====================================================
        // SAFE VALUES
        // ====================================================

        const taskName =
          escapeTimelineHtml(
            task.task || "Unnamed task"
          );


        const unit =
          escapeTimelineHtml(
            task.unit || "—"
          );


        const dueLabel =
          typeof formatDate === "function"
            ? formatDate(
                task.due_date
              )
            : escapeTimelineHtml(
                task.due_date
              );


        // ====================================================
        // TIMELINE ITEM
        // ====================================================

        return `
          <div
            class="asset-timeline-item ${timelineClass}"
            data-task-id="${Number(task.id)}"
            data-work-type="${Number(task.breakdown_id) > 0 ? 'bd' : preventive ? 'pp' : 'sm'}"
            title="${taskName}"
          >

            <!-- Timeline marker -->
            <div class="asset-timeline-marker"></div>


            <!-- Task card -->
            <div class="asset-timeline-item-card">

              <div class="asset-timeline-item-top">

                <span class="asset-timeline-type">
                  ${typeLabel}
                </span>

                <span class="asset-timeline-relative">
                  ${relativeLabel}
                </span>

              </div>


              <div class="asset-timeline-task">
                ${taskName}
              </div>


              <div class="asset-timeline-meta">

                <span>
                  📅 ${dueLabel}
                </span>

                <span>
                  📍 ${unit}
                </span>

                <span>
                  ⏱ ${durationLabel}
                </span>

              </div>

            </div>

          </div>
        `;

      })
      .join("");


  // ==========================================================
  // FINAL TIMELINE HTML
  // ==========================================================

  container.innerHTML = `
    <div class="asset-timeline-track">

      <!-- Horizontal timeline line -->
      <div class="asset-timeline-line"></div>

      ${itemsHtml}

    </div>
  `;
  /* ==========================================================
      ENABLE DRAG TO SCROLL
    ========================================================== */

    initAssetMaintenanceTimelineDrag();
    syncAssetOverviewTheme();

}

/* ============================================================
   ASSET MAINTENANCE TIMELINE — DRAG SCROLL

   Allows horizontal scrolling with:
   - left mouse button
   - grab + drag

   IMPORTANT:
   - Native horizontal scrollbar remains active.
   - Listener is attached only once.
============================================================ */

function initAssetMaintenanceTimelineDrag() {

  const container =
    document.getElementById(
      "assetMaintenanceTimeline"
    );


  if (!container) {
    return;
  }


  /* =====================
     ATTACH ONLY ONCE
  ===================== */

  if (
    container.dataset.dragScrollReady === "true"
  ) {
    return;
  }


  container.dataset.dragScrollReady =
    "true";


  /* =====================
     DRAG STATE
  ===================== */

  let isDragging =
    false;

  let startX =
    0;

  let startScrollLeft =
    0;


  /* =====================
     MOUSE DOWN
  ===================== */

  container.addEventListener(
    "mousedown",
    event => {

      /*
        Left mouse button only.
      */

      if (event.button !== 0 || assetRegister?.modern) {
        return;
      }


      isDragging =
        true;


      container.classList.add(
        "is-dragging"
      );


      startX =
        event.clientX;

      startScrollLeft =
        container.scrollLeft;

    }
  );


  /* =====================
     MOUSE MOVE
  ===================== */

  window.addEventListener(
    "mousemove",
    event => {

      if (!isDragging) {
        return;
      }


      const deltaX =
        event.clientX - startX;


      container.scrollLeft =
        startScrollLeft - deltaX;


      /*
        Prevent browser text selection
        while dragging.
      */

      event.preventDefault();

    }
  );


  /* =====================
     END DRAG
  ===================== */

  const stopDrag = () => {

    if (!isDragging) {
      return;
    }


    isDragging =
      false;


    container.classList.remove(
      "is-dragging"
    );

  };


  window.addEventListener(
    "mouseup",
    stopDrag
  );


  window.addEventListener(
    "blur",
    stopDrag
  );

}

// ============================================================
// POPULATE ASSET OVERVIEW HEADER
//
// Γεμίζει ΜΟΝΟ τα νέα στοιχεία του Overview:
//
// - Asset model
// - Serial number
// - Line
// - Status
// - Description
//
// Δεν αλλάζει:
// - KPI calculations
// - Active Tasks
// - Breakdowns
// - History
// ============================================================

function populateAssetOverviewHeader(asset) {

  if (!asset) return;


  // ==========================================================
  // RESOLVE ASSET VALUES
  //
  // Χρησιμοποιούμε fallbacks ώστε να δουλέψει
  // με τα υπάρχοντα field names του Asset object.
  // ==========================================================

  const model =
    asset.model ||
    asset.machine_name ||
    asset.name ||
    "—";


  const serial =
    asset.serial_number ||
    asset.serial ||
    "—";


  const line =
    asset.line_name ||
    asset.line_code ||
    asset.line ||
    "—";


  const status =
    asset.status ||
    "Active";


  const description =
    asset.description ||
    asset.notes ||
    "No asset description available.";


  // ==========================================================
  // SMALL HELPER
  // ==========================================================

  const setText = (
    elementId,
    value
  ) => {

    const element =
      document.getElementById(
        elementId
      );

    if (element) {
      element.textContent =
        value ?? "—";
    }

  };


  // ==========================================================
  // TOP ASSET HEADER
  // ==========================================================

  setText(
    "assetOverviewModel",
    model
  );


  setText(
    "assetOverviewSerial",
    `SN: ${serial}`
  );


  setText(
    "assetOverviewLine",
    line
  );


  setText(
    "assetOverviewStatus",
    status
  );


  // ==========================================================
  // ASSET INFORMATION STRIP
  // ==========================================================

  setText(
    "assetInfoModel",
    model
  );


  setText(
    "assetInfoSerial",
    serial
  );


  setText(
    "assetInfoLine",
    line
  );


  // Κρατάμε το υπάρχον ID
  // ώστε να συνεχίσει να χρησιμοποιείται και από παλιό code.
  setText(
    "assetViewDescription",
    description
  );


  // ==========================================================
  // STATUS CLASS
  //
  // Προς το παρόν μόνο display.
  // Δεν αλλάζει πραγματικό Asset status.
  // ==========================================================

  const statusElement =
    document.getElementById(
      "assetOverviewStatus"
    );


  if (statusElement) {

    statusElement.classList.toggle(
      "is-active",
      String(status)
        .trim()
        .toUpperCase() === "ACTIVE"
    );

  }

}

// =====================
// HEADER
//
// Legacy Asset header renderer.
//
// Ο παλιός header έχει αφαιρεθεί από το HTML,
// αλλά η function παραμένει για compatibility
// επειδή καλείται ήδη από την openAssetViewBySerial().
//
// Αν τα legacy elements δεν υπάρχουν,
// η function απλώς δεν κάνει τίποτα.
// =====================

function renderAssetViewHeader(src) {

  // ==========================================================
  // LEGACY TITLE
  // ==========================================================

  const titleEl =
    document.getElementById(
      "assetViewTitle"
    );


  if (titleEl) {

    titleEl.innerHTML = `
      ${src.machine_name || "-"}
      <small class="asset-sn">
        SN: ${src.serial_number || "-"}
      </small>
    `;

  }


  // ==========================================================
  // LEGACY LINE
  // ==========================================================

  const lineEl =
    document.getElementById(
      "assetViewLine"
    );


  if (lineEl) {

    lineEl.textContent =
      src.line_code || "-";

  }


  // ==========================================================
  // LEGACY STATUS
  // ==========================================================

  const statusEl =
    document.getElementById(
      "assetViewStatus"
    );


  if (statusEl) {

    statusEl.textContent =
      "Active";

  }

}

// Modern navigation reuses the existing tables and tab handlers. The photo
// loader retains sole control of the image URL and fallback visibility.
function syncAssetOverviewTheme() {
  const panel = document.querySelector('#assetViewOverlay [data-panel="overview"]');
  if (!panel) return;
  const modern = assetRegister?.modern;
  const asset = state.assetsData?.find(item =>
    String(item.serial_number) === String(state.currentAssetSerial));
  panel.querySelector(".asset-workload")?.remove();
  if (modern && asset) {
    const workload = document.createElement("div");
    workload.className = "asset-info-item asset-workload";
    workload.innerHTML = '<span class="asset-info-label">Next 30 days</span><strong></strong>';
    workload.querySelector("strong").textContent = "~" + getAssetTaskStats(asset.id).workloadHours30d + " h";
    panel.querySelector(".asset-info-health").before(workload);
  }
  const fallback = document.getElementById("assetOverviewImageFallback");
  if (fallback) {
    if (modern) {
      const model = document.getElementById("assetOverviewModel")?.textContent;
      fallback.innerHTML = assetRegister.drawing(model);
    } else if (fallback.querySelector("svg")) {
      fallback.textContent = "🏭";
    }
  }

  const filter = document.getElementById("assetOverviewFilter");
  if (!modern && filter) {
    filter.remove();
    renderAssetTasksTable(state.assetActiveTasks || []);
  }

  function link(element, action) {
    if (!element) return;
    if (!modern) {
      element.removeAttribute("role");
      element.removeAttribute("tabindex");
      element.onclick = element.onkeydown = null;
      return;
    }
    element.setAttribute("role", "button");
    element.tabIndex = 0;
    element.onclick = action;
    element.onkeydown = event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        action();
      }
    };
  }

  function openTasks(label, matches) {
    const input = document.getElementById("assetTaskSearch");
    if (input) input.value = "";
    state.assetTaskSearchQuery = "";
    activateAssetTab("active");
    if (!matches) return;
    const clear = document.createElement("button");
    clear.id = "assetOverviewFilter";
    clear.type = "button";
    clear.textContent = label + " ×";
    clear.onclick = () => activateAssetTab("active");
    input.closest(".asset-task-search-wrap").before(clear);
    renderAssetTasksTable(state.assetActiveTasks.filter(matches));
  }

  link(panel.querySelector(".kpi-planned"), () => openTasks());
  link(panel.querySelector(".kpi-overdue"), () =>
    openTasks("Overdue", task => getDueState(task) === "overdue"));
  link(panel.querySelector(".kpi-history"), () => activateAssetTab("history"));
  link(panel.querySelector(".summary-next-maintenance"), () => openTasks());
  link(panel.querySelector(".summary-latest-breakdown"), () => activateAssetTab("breakdowns"));
  link(panel.querySelector(".summary-latest-activity"), () => activateAssetTab("history"));
  panel.querySelectorAll(".asset-timeline-item").forEach(item => {
    const id = Number(item.dataset.taskId);
    link(item, () => {
      const matches = task => Number(task.id) === id;
      if (state.assetActiveTasks.some(matches)) openTasks("Task #" + id, matches);
      else if (!state.assetSelectedTaskIds?.size) viewTask(id);
    });
  });
}

// =====================
// KPI COUNTS
// =====================

function renderAssetKpis(tasks, history) {
  if (!Array.isArray(tasks)) tasks = [];
  if (!Array.isArray(history)) history = [];

  // μόνο ενεργά (όχι Done)
  const activeTasks = tasks.filter(t => t.status !== "Done");

  const preventiveCount = activeTasks.filter(t => isPreventive(t)).length;

  const plannedManualCount = activeTasks.filter(t =>
    isPlannedManual(t)
  ).length;

  const overdueCount = activeTasks.filter(
    t => getDueState(t) === "overdue"
  ).length;

  const historyCount = history.length;

  // 🟨 Planned KPI → colored breakdown
  const plannedLabel = `
  <div class="asset-kpi-line">
    <span class="asset-status preventive">${preventiveCount} prev</span>
    <span class="sep">,</span>
    <span class="asset-status planned">${plannedManualCount} planned (manual)</span>
  </div>
`;

  document.getElementById("assetPlannedCount").innerHTML = plannedLabel;
  document.getElementById("assetOverdueCount").textContent = overdueCount;
  document.getElementById("assetHistoryCount").textContent = historyCount;
}

// =====================
// MTTR PER ASSET (minutes)
// Uses shared breakdown helper
// =====================

function getAssetMttrBySerial(serial) {

  if (
    !Array.isArray(state.assetBreakdowns)
  ) {
    return null;
  }

  const closedBreakdowns =
    state.assetBreakdowns.filter(b =>
      String(b.status || "").toUpperCase() === "CLOSED" &&
      b.started_at &&
      b.closed_at
    );

  if (closedBreakdowns.length === 0) {
    return null;
  }

  const durations =
    closedBreakdowns
      .map(b => {

        const start =
          new Date(b.started_at);

        const end =
          new Date(b.closed_at);

        const minutes =
          (end - start) / 60000;

        return minutes;

      })
      .filter(min =>
        Number.isFinite(min) &&
        min >= 0
      );

  if (durations.length === 0) {
    return null;
  }

  const totalMin =
    durations.reduce(
      (sum, min) => sum + min,
      0
    );

  return {
    mttrMinutes:
      Math.round(
        totalMin / durations.length
      ),

    breakdownCount:
      durations.length
  };
}

// =====================
// RENDER ASSET MTBF + LAST BREAKDOWN
// Uses shared breakdown helper
// =====================

function renderAssetMtbf(serial) {

  const mtbfEl =
    document.getElementById(
      "assetMtbfValue"
    );

  if (!mtbfEl) return;

  const breakdowns =
    Array.isArray(state.assetBreakdowns)
      ? state.assetBreakdowns
          .filter(b => b.started_at)
          .sort(
            (a, b) =>
              new Date(a.started_at) -
              new Date(b.started_at)
          )
      : [];

  if (breakdowns.length < 2) {
    mtbfEl.textContent = "—";
    return;
  }

  const intervals = [];

  for (
    let i = 1;
    i < breakdowns.length;
    i++
  ) {

    const previous =
      new Date(
        breakdowns[i - 1].started_at
      );

    const current =
      new Date(
        breakdowns[i].started_at
      );

    const minutes =
      (current - previous) / 60000;

    if (
      Number.isFinite(minutes) &&
      minutes > 0
    ) {
      intervals.push(minutes);
    }
  }

  if (intervals.length === 0) {
    mtbfEl.textContent = "—";
    return;
  }

  const totalMinutes =
    intervals.reduce(
      (sum, min) => sum + min,
      0
    );

  const mtbfMinutes =
    Math.round(
      totalMinutes /
      intervals.length
    );

  mtbfEl.textContent =
    formatDuration(mtbfMinutes);
}

// =====================
// ASSET DOWN - LAST 30 DAYS
// =====================

function renderAssetDown30Days() {

  const downEl =
    document.getElementById(
      "assetDown30Value"
    );

  if (!downEl) return;

  const breakdowns =
    Array.isArray(state.assetBreakdowns)
      ? state.assetBreakdowns
      : [];

  const now =
    new Date();

  const fromDate =
    new Date(
      now.getTime() -
      30 * 24 * 60 * 60 * 1000
    );

  const totalSeconds =
    breakdowns
      .filter(b => {

        if (!b.started_at) {
          return false;
        }

        const startedAt =
          new Date(b.started_at);

        return (
          !Number.isNaN(startedAt.getTime()) &&
          startedAt >= fromDate &&
          startedAt <= now
        );

      })
      .reduce(
        (sum, b) => {

          const seconds =
            Number(
              b.effective_down_seconds
            );

          return (
            sum +
            (
              Number.isFinite(seconds) &&
              seconds > 0
                ? seconds
                : 0
            )
          );

        },
        0
      );

  if (totalSeconds <= 0) {
    downEl.textContent = "0m";
    return;
  }

  downEl.textContent =
    formatDuration(
      Math.round(
        totalSeconds / 60
      )
    );
}

/* =====================
   GET LAST BREAKDOWN INFO BY SERIAL
   Uses shared breakdown helper
===================== */

function getLastBreakdownInfo(serial) {

  if (
    !Array.isArray(state.assetBreakdowns) ||
    state.assetBreakdowns.length === 0
  ) {
    return null;
  }

  const latest = [...state.assetBreakdowns].sort(
    (a, b) =>
      new Date(b.started_at || 0) -
      new Date(a.started_at || 0)
  )[0];

  if (!latest?.started_at) {
    return null;
  }

  return {
    started_at: latest.started_at
  };
}

// =====================
// RENDER ASSET MTTR KPI
// =====================

function renderAssetMttrKpis(serial) {
  const mttrEl = document.getElementById("assetMttrValue");
  if (!mttrEl) return;

  const mttr = getAssetMttrBySerial(serial);
  const last = getLastBreakdownInfo(serial);

  let mttrLabel = "—";
  let breakdownLabel = "";
  let lastLabel = "";

  // MTTR value
  if (
    mttr &&
    Number.isFinite(Number(mttr.mttrMinutes)) &&
    mttr.mttrMinutes > 0
  ) {
    mttrLabel = `${Math.round(mttr.mttrMinutes)}m`;

    if (Number.isFinite(Number(mttr.breakdownCount)) && mttr.breakdownCount > 0) {
      breakdownLabel = ` • ${mttr.breakdownCount} breakdowns`;
    }
  }

  // Last breakdown info
  if (last && last.started_at) {
    lastLabel = `
      <div class="kpi-sub">
        Last breakdown: ${formatDate(last.started_at)}
      </div>
    `;
  }

  mttrEl.innerHTML = `
    ${mttrLabel}
    ${breakdownLabel}
    ${lastLabel}
  `;
}
/* =====================
    ASSET HISTORY LEGEND COUNTERS (SAFE)
===================== */

function updateAssetHistoryLegendCounts(history) {
  const allEl = document.getElementById("histAllCount");
  const bEl = document.getElementById("assetHistoryCountBreakdown");
  const pEl = document.getElementById("assetHistoryCountPreventive");
  const mEl = document.getElementById("assetHistoryCountPlanned");

  if (!allEl || !bEl || !pEl || !mEl) return;

  const list = Array.isArray(history) ? history : [];

  let unplanned = 0;
  let preventive = 0;
  let planned = 0;

  list.forEach(e => {

    const t = getExecutionType(e);

    if (
      t === "restoration" ||
      t === "unplanned"
    ) {
      unplanned++;
    }
    else if (t === "preventive") {
      preventive++;
    }
    else if (t === "planned") {
      planned++;
    }

  });

  allEl.textContent = list.length;
  bEl.textContent = unplanned;     // 🔴 Breakdowns = unplanned
  pEl.textContent = preventive;    // 🟢 Preventive
  mEl.textContent = planned;       // 🟡 Planned (manual)
}

// =====================
// REFRESH ASSET VIEW DATA (FROM STATE)
// =====================

async function refreshAssetView() {
  if (!state.currentAssetSerial) return;

  // 🔄 reload GLOBAL data
  await loadTasks();
  await loadHistory();

  const serial =
    String(state.currentAssetSerial).trim();

  // =====================
  // RELOAD NEW BREAKDOWNS
  // =====================

  const breakdownRes =
    await fetch(`${API}/breakdowns`);

  if (!breakdownRes.ok) {
    throw new Error(
      "Failed to load breakdowns"
    );
  }

  const allBreakdowns =
    await breakdownRes.json();

  renderRefreshedAsset(serial, allBreakdowns);
}

function renderRefreshedAsset(serial, allBreakdowns, background = false) {
  if (serial !== String(state.currentAssetSerial || "").trim()) return;
  buildAssetViewData(serial);
  const currentAsset =
    Array.isArray(state.assetsData)
      ? state.assetsData.find(a =>
          String(a.serial_number || "").trim() === serial
        )
      : null;

  state.assetBreakdowns =
    Array.isArray(allBreakdowns) && currentAsset
      ? allBreakdowns.filter(b =>
          Number(b.asset_id) ===
          Number(currentAsset.id)
        )
      : [];

  // reset history legend filter to "all" on refresh
  if (!background) state.assetHistoryTypeFilter = "all";
  if (background) {
    if (currentAsset) populateAssetOverviewHeader(currentAsset);
    renderAssetKpis(state.assetAllTasks, state.assetHistoryTasks);
  }

  updateAssetHistoryLegendCounts(
    state.assetHistoryTasks
  );

  highlightActiveHistoryLegend();

  // ============================================================
  // REFRESH NEW OVERVIEW DETAILS
  //
  // Ανανεώνει:
  // - Last Service
  // - Next Preventive
  // - Overdue
  // - Latest Activity
  // - Latest Breakdown
  // - Health
  // ============================================================

  if (
    typeof renderAssetOverviewDetails === "function"
  ) {
    renderAssetOverviewDetails();
  }

  // ============================================================
  // REFRESH MAINTENANCE TIMELINE
  //
  // Ανανέωση του Timeline μετά από αλλαγές / Done / refresh.
  // ============================================================

  if (
    typeof renderAssetMaintenanceTimeline === "function"
  ) {
    renderAssetMaintenanceTimeline();
  }

  // =====================
  // REFRESH ASSET KPIs
  // =====================

  renderAssetMttrKpis(
    state.currentAssetSerial
  );

  renderAssetMtbf(
    state.currentAssetSerial
  );

  renderAssetDown30Days();

  // =====================
  // RE-RENDER ACTIVE TAB
  // =====================

  const activeTab =
    document.querySelector(
      ".asset-tab.active"
    )?.dataset.tab || "active";

  if (!background) activateAssetTab(activeTab);
  else if (activeTab === "active") renderAssetTasksTable(state.assetActiveTasks);
  else if (activeTab === "history") renderAssetHistoryTable(state.assetHistoryTasks);
}
// =====================
// ASSET HISTORY LEGEND – CLICK HANDLER (DELEGATED)
// =====================
document.addEventListener("click", e => {
  const item = e.target.closest(".asset-history-legend .legend-item");
  if (!item) return;

  const type = item.dataset.type || "all";

  console.log("🟡 HISTORY LEGEND CLICK:", type);

  state.assetHistoryTypeFilter = type;
  state.assetHistoryTaskFilter = null;

  highlightActiveHistoryLegend();

  renderAssetHistoryTable(state.assetHistoryTasks);
});

// =====================
// PRINT ASSET PREVENTIVE BUTTON (SAFE)
// =====================
document
  .getElementById("printAssetPreventiveBtn")
  ?.addEventListener("click", () => {
    if (!state.currentAssetSerial) {
      alert("No asset selected");
      return;
    }

    printAssetPreventivePlan(state.currentAssetSerial);
  });
  
  // =====================
  // ASSET ADD TASK BUTTON (USING CURRENT ASSET CONTEXT)
  // =====================

  document.getElementById("assetAddTaskBtn")
    ?.addEventListener("click", () => {

      if (!state.currentAssetSerial) {
        alert("Asset context missing");
        return;
      }

      const ref =
        state.assetAllTasks[0] ||
        state.assetsData.find(a =>
          String(a.serial_number).trim() === String(state.currentAssetSerial).trim()
        );

      if (!ref) {
        alert("Asset data not found");
        return;
      }

      // Bring Add Task modal above Asset View
      const addOverlay = document.getElementById("addTaskOverlay");
      if (addOverlay) {
        addOverlay.style.zIndex = "1200"; // higher than assetViewOverlay
      }

      openAddTaskForAsset(
        ref.machine_name || ref.model,
        state.currentAssetSerial,
        ref.line_code || ref.line
      );
    });

  /* =====================
    FILTER ASSET ACTIVE TASKS – FREE TEXT
  ===================== */

  function getFilteredAssetActiveTasks(tasks) {

    const list =
      Array.isArray(tasks) ? tasks : [];

    const query =
      String(state.assetTaskSearchQuery || "")
        .trim()
        .toLowerCase();

    // No search → return all active tasks
    if (!query) {
      return list;
    }

    return list.filter(task => {

      const searchableText = [
        task.task,
        task.section,
        task.unit,
        task.type,
        task.notes
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return searchableText.includes(query);
    });
  }

// =====================
// ASSET ACTIVE TASKS – FREE TEXT SEARCH
// =====================

document
  .getElementById("assetTaskSearch")
  ?.addEventListener("input", e => {
    document.getElementById("assetOverviewFilter")?.remove();

    state.assetTaskSearchQuery =
      e.target.value || "";

    renderAssetTasksTable(
      Array.isArray(state.assetActiveTasks)
        ? state.assetActiveTasks
        : []
    );
  });

// =====================
// PRINT ASSET HISTORY
// =====================

document
  .getElementById("printAssetHistoryBtn")
  ?.addEventListener("click", printAssetHistory);
  
