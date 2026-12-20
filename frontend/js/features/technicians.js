// =====================
// LOAD TECHNICIANS
// =====================
async function loadTechnicians() {

  const res = await fetch(`${API}/technicians`);
  const data = await res.json();

  console.log("TECHNICIANS RESPONSE:", data);

  state.techniciansData = data;

  renderTechniciansTable();
  refreshTechnicianDropdowns(); 
  await loadLoginTechnicians(); 
}

/**
 * Refreshes all technician-related dropdowns across the app.
 * Call this after adding/editing/deleting a technician to ensure
 * all dropdowns show the latest data.
 */

function refreshTechnicianDropdowns() {

  if (typeof populateTechnicianDropdown === "function") {
    populateTechnicianDropdown();
  }

  if (typeof populateBreakdownTechnicians === "function") {
    populateBreakdownTechnicians();
  }

  if (typeof populateEditTechnicianDropdown === "function") {
    populateEditTechnicianDropdown();
  }

  if (typeof populateHistoryTechnicianFilter === "function") {
    populateHistoryTechnicianFilter();
  }

}

// =====================
// RENDER TABLE
// =====================
function renderTechniciansTable() {
  const tbody =
    document.querySelector("#techniciansTable tbody");

  if (!tbody) return;

  tbody.innerHTML = "";

  if (technicianDirectory.modern) {
    technicianDirectory.render();
    return;
  }

  state.techniciansData.forEach(t => {
    const tr = document.createElement("tr");

    tr.innerHTML = `
      <td>${t.name}</td>

      <td>${t.role || "-"}</td>

      <td>
        ${
          t.phone
            ? `<a href="tel:${t.phone}">${t.phone}</a>`
            : "-"
        }
      </td>

      <td>
        ${
          t.email
            ? `<a href="mailto:${t.email}">${t.email}</a>`
            : "-"
        }
      </td>

      <td>
        ${
          t.is_user === true
            ? "✅ Yes"
            : "❌ No"
        }
      </td>

      <td>
        ${
          t.active === false
            ? "Inactive"
            : "Active"
        }
      </td>

      <td>
        <button
          class="btn-icon admin-only"
          onclick="editTechnician(${t.id})"
          title="Edit technician"
        >
          ✏️
        </button>

        <button
          class="btn-icon admin-only"
          onclick="deleteTechnician(${t.id})"
          title="Delete technician"
        >
          🗑
        </button>

        <button
          class="btn-icon admin-only"
          onclick="openTechnicianActivity(${t.id})"
          title="View technician activity"
        >
          📋
        </button>
      </td>
    `;

    tbody.appendChild(tr);
  });

  // Re-apply role visibility after dynamic table render
  if (typeof applyRoleVisibility === "function") {
    applyRoleVisibility();
  }
}

// =====================
// OPEN ADD MODAL
// =====================
function openAddTechnician() {
  state.currentEditingTechnician = null;

  document.getElementById("technicianModalTitle").textContent =
    "Add Technician";

  document.getElementById("tech-name").value = "";

  document.getElementById("tech-role").value =
    "Technician";

  document.getElementById("tech-is-user").value =
    "false";

  document.getElementById("tech-status").value =
    "active";

  document.getElementById("tech-phone").value = "";
  document.getElementById("tech-email").value = "";

  document.getElementById(
    "technicianModalOverlay"
  ).style.display = "flex";
}


// =====================
// OPEN EDIT MODAL
// =====================
function editTechnician(id) {

  const tech =
    state.techniciansData.find(
      t => t.id === id
    );


  if (!tech) {

    alert(
      "Technician not found"
    );

    return;
  }


  state.currentEditingTechnician =
    id;


  document.getElementById(
    "technicianModalTitle"
  ).textContent =
    "Edit Technician";


  document.getElementById(
    "tech-name"
  ).value =
    tech.name || "";


  /* =====================
     ROLE
  ===================== */

  const role =
    String(
      tech.role || ""
    )
      .trim()
      .toLowerCase();


  const roleMap = {

    technician:
      "Technician",

    supervisor:
      "Planner",

    planner:
      "Planner",

    admin:
      "Admin",

    manager:
      "Manager",

    shift_foreman:
      "Shift Foreman",

    "shift foreman":
      "Shift Foreman"

  };


  document.getElementById(
    "tech-role"
  ).value =
    roleMap[role] ||
    "Technician";


  /* =====================
     USER
  ===================== */

  document.getElementById(
    "tech-is-user"
  ).value =
    tech.is_user === true
      ? "true"
      : "false";


  /* =====================
     STATUS
  ===================== */

  document.getElementById(
    "tech-status"
  ).value =
    tech.active === false
      ? "inactive"
      : "active";


  /* =====================
     CONTACT
  ===================== */

  document.getElementById(
    "tech-phone"
  ).value =
    tech.phone || "";


  document.getElementById(
    "tech-email"
  ).value =
    tech.email || "";


  /* =====================
     OPEN MODAL
  ===================== */

  document.getElementById(
    "technicianModalOverlay"
  ).style.display =
    "flex";

}

// =====================
// CLOSE MODAL
// =====================
function closeTechnicianModal() {
  document.getElementById(
    "technicianModalOverlay"
  ).style.display = "none";
}

// =====================
// SAVE TECHNICIAN
// =====================
async function saveTechnician() {
  const saveBtn =
    document.getElementById("saveTechnicianBtn");

  if (saveBtn.disabled) return;

  saveBtn.disabled = true;
  saveBtn.textContent = "Saving...";

  const name =
    document.getElementById("tech-name").value.trim();

  const role =
    document.getElementById("tech-role").value;

  const status =
    document.getElementById("tech-status").value;

  const phone =
    document.getElementById("tech-phone").value.trim();

  const email =
    document.getElementById("tech-email").value.trim();

  const isUser =
    document.getElementById("tech-is-user").value === "true";

  if (!name) {
    alert("Name is required");

    saveBtn.disabled = false;
    saveBtn.textContent = "Save";

    return;
  }

  const editingId =
    state.currentEditingTechnician;

  const url = editingId
    ? `${API}/technicians/${editingId}`
    : `${API}/technicians`;

  const method =
    editingId ? "PATCH" : "POST";

  try {
    const res = await fetch(url, {
      method,

      headers: {
        "Content-Type": "application/json",
        "x-cmms-role":
          localStorage.getItem("cmmsRole")
      },

      body: JSON.stringify({
        name,
        role,
        phone,
        email,
        active: status === "active",
        is_user: isUser
      })
    });

    if (!res.ok) {
      const err = await res.json();

      throw new Error(
        err.error || "Save failed"
      );
    }

    const savedTech =
      await res.json();

    closeTechnicianModal();

    // ADD
    if (!editingId) {
      state.techniciansData.push(savedTech);
    }

    // EDIT
    else {
      const index =
        state.techniciansData.findIndex(
          technician =>
            technician.id === editingId
        );

      if (index !== -1) {
        state.techniciansData[index] =
          savedTech;
      }
    }

    renderTechniciansTable();
    refreshTechnicianDropdowns();
    await loadLoginTechnicians();

  } catch (err) {
    console.error(
      "SAVE TECHNICIAN ERROR:",
      err
    );

    alert(err.message);

  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save";
  }
}
// =====================
// DELETE TECHNICIAN
// =====================
async function deleteTechnician(id) {

  if (!confirm("Delete this technician?")) return;

  try {

    const res = await fetch(`${API}/technicians/${id}`, {
      method: "DELETE",
      headers: {
        "x-cmms-role": localStorage.getItem("cmmsRole")
      }
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Delete failed");
    }

    // 🔹 remove from state
    state.techniciansData =
      state.techniciansData.filter(t => t.id !== id);

    // 🔹 re-render table
    renderTechniciansTable();
    refreshTechnicianDropdowns();
    await loadLoginTechnicians();
  } catch (err) {

    console.error("DELETE TECHNICIAN ERROR:", err);
    alert(err.message);

  }

}
// =====================
// ACTIVITY LOG – TEMPORARY UI HANDLERS
// =====================

function openAllTechnicianActivity() {
  if (technicianDirectory.modern) return technicianDirectory.activity();

  document.getElementById("technicianActivityTitle").textContent =
    "📋 Technician Activity";

  document.getElementById("technicianActivityOverlay").style.display =
    "flex";

}

function openTechnicianActivity(technicianId) {
  if (technicianDirectory.modern) return technicianDirectory.activity(technicianId);

  const technician =
    state.techniciansData.find(t => t.id === technicianId);

  if (!technician) {
    alert("Technician not found");
    return;
  }

  document.getElementById("technicianActivityTitle").textContent =
    `📋 Activity - ${technician.name}`;

  document.getElementById("technicianActivityOverlay").style.display =
    "flex";

}

function closeTechnicianActivity() {
  technicianDirectory.clearActivity();

  document.getElementById("technicianActivityOverlay").style.display =
    "none";
    
}

// =====================
// BUTTON EVENTS
// =====================

document
  .getElementById("addTechnicianBtn")
  ?.addEventListener("click", openAddTechnician);

document
  .getElementById("technicianActivityLogBtn")
  ?.addEventListener("click", openAllTechnicianActivity);

document
  .getElementById("cancelTechnicianBtn")
  ?.addEventListener("click", closeTechnicianModal);

document
  .getElementById("saveTechnicianBtn")
  ?.addEventListener("click", saveTechnician);

document
  .querySelector('[data-tab="technicians"]')
  ?.addEventListener("click", loadTechnicians);
document
  .getElementById("closeTechnicianActivityBtn")
  ?.addEventListener("click", closeTechnicianActivity);

// Modern presentation only. The existing editor and CRUD handlers remain shared.
const technicianDirectory = (() => {
  const el = id => document.getElementById(id);
  const filters = el("techDirectory");
  const [search,role,status,user] = filters.querySelectorAll("input,select");
  const count = el("techDirectoryCount");
  const list = el("techniciansTable").tBodies[0];
  const log = el("technicianActivityTable").tBodies[0];
  const period = el("activityDateFilter");
  const person = el("activityTechnicianFilter");
  const query = el("activitySearch");
  const more = el("moreTechActivity");
  let modern = false, request, picker, records, limit;
  const people = () => Array.isArray(state.techniciansData) ? state.techniciansData : [];
  const roleName = t => {
    const raw = String(t.role || "—").replaceAll("_"," ");
    return raw.toLowerCase() === "supervisor" ? "Planner" :
      raw.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
  };
  const active = t => t.active === false ? "Inactive" : "Active";
  const access = t => t.is_user === true ? "Yes" : "No";
  const normalize = value => String(value).normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
  function node(tag,text,cls) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (cls) element.className = cls;
    return element;
  }
  function button(label,fn,cls) {
    const b = node("button",label,cls);
    b.type = "button";
    b.onclick = fn;
    return b;
  }
  function cell(row,label,value) {
    const td = row.insertCell();
    td.dataset.label = label;
    td.append(value ?? "—");
    return td;
  }
  function message(body,text) {
    body.replaceChildren();
    cell(body.insertRow(),"",text).colSpan = 7;
  }
  function render() {
    if (!modern) return;
    const data = people();
    const selected = role.value;
    const roles = [...new Set(data.map(roleName))].sort();
    role.replaceChildren(new Option("All roles",""), ...roles.map(r => new Option(r,r)));
    if (roles.includes(selected)) role.value = selected;
    const term = normalize(search.value.trim());
    const matches = data.filter(t =>
      (!role.value || roleName(t) === role.value) &&
      (!status.value || active(t) === status.value) &&
      (!user.value || access(t) === user.value) &&
      normalize([t.name,t.phone,t.email].join(" ")).includes(term));
    list.replaceChildren();
    for (const t of matches) {
      const row = list.insertRow();
      const name = node("div",t.name,"tech-person");
      const initials = String(t.name || "").trim().split(/\s+/).slice(0,2).map(s=>s.charAt(0)).join("").toUpperCase();
      const avatar = node("span",initials,"tech-avatar");
      avatar.setAttribute("aria-hidden","true");
      name.prepend(avatar);
      cell(row,"Name",name);
      cell(row,"Role",node("span",roleName(t),"tech-pill"));
      for (const [label,prefix,value] of [["Phone","tel:",t.phone],["Email","mailto:",t.email]]) {
        const link = node("a",value);
        link.href = prefix + value;
        cell(row,label,value ? link : "—");
      }
      cell(row,"CMMS User",node("span",access(t),t.is_user === true ? "tech-pill blue" : "tech-pill"));
      cell(row,"Status",node("span",active(t),t.active === false ? "tech-pill" : "tech-pill green"));
      const actionsCell = cell(row,"Actions","");
      if (hasRole("admin")) {
        const actions = node("div","","tech-actions admin-only");
        actions.append(button("Edit",()=>editTechnician(t.id)),button("Activity",()=>activity(t.id)),
          button("Delete",()=>deleteTechnician(t.id),"tech-delete"));
        actionsCell.append(actions);
      }
    }
    if (!matches.length) message(list,"No matching technicians");
    count.textContent = "Showing " + matches.length + " of " + data.length + " · " +
      data.filter(t=>t.active !== false).length + " active · " +
      data.filter(t=>t.is_user === true).length + " CMMS users";
  }
  filters.addEventListener("input",render);
  function reset() {
    search.value = role.value = status.value = user.value = "";
    render();
  }
  filters.querySelector("button").onclick = reset;

  // Execution history has no reliable creation or bulk-operation events.
  function clearActivity() {
    if (!request) return;
    request.abort();
    request = records = null;
    picker?.destroy();
    picker = null;
    el("activityDateRange").value = "";
    el("activityDateRange").hidden = false;
    person.replaceChildren(new Option("All technicians",""));
    query.value = "";
    period.value = "7";
    period.disabled = false;
    el("techActivityScope").hidden = el("clearTechDates").hidden = more.hidden = true;
    log.replaceChildren();
  }
  function showRecords(extend = false) {
    if (!records || !modern) return;
    const dates = picker?.selectedDates || [];
    period.disabled = dates.length > 0;
    el("clearTechDates").hidden = !dates.length;
    const start = new Date(dates[0] || Date.now());
    start.setHours(0,0,0,0);
    if (!dates.length && period.value !== "all") start.setDate(start.getDate()-Number(period.value)+1);
    const end = new Date(dates[1] || dates[0] || Date.now());
    end.setHours(23,59,59,999);
    const term = normalize(query.value.trim());
    const matches = records.filter(h => {
      if (person.value && String(h.technician_id) !== person.value) return false;
      const time = new Date(h.executed_at);
      if (!Number.isFinite(time.getTime()) || time > end || ((dates.length || period.value !== "all") && time < start)) return false;
      return normalize([h.machine,h.serial_number,h.task,h.task_id,h.line,h.reference].join(" ")).includes(term);
    });
    limit = extend ? limit + 50 : 50;
    more.hidden = matches.length <= limit;
    log.replaceChildren();
    if (!matches.length) message(log,"No matching completed work orders");
    for (const h of matches.slice(0,limit)) {
      const row = log.insertRow();
      cell(row,"Date & Time",new Date(h.executed_at).toLocaleString("el-GR"));
      cell(row,"Technician",h.executed_by);
      cell(row,"Action","Completed WO");
      const type = getExecutionType(h);
      const [label,color] = type === "preventive" ? ["Preventive","blue"] :
        type === "planned" ? ["Planned","amber"] : ["Breakdown","red"];
      cell(row,"Type",node("span",label,"tech-pill "+color));
      cell(row,"Asset",[h.machine,h.serial_number,h.line].filter(Boolean).join(" · "));
      cell(row,"Reference",h.reference);
      const details = node("details","");
      details.append(node("summary","View"),node("strong",h.task),
        node("p",[h.section,h.unit,h.duration_min != null ? h.duration_min+" min" : "",h.notes].filter(Boolean).join(" · ")));
      cell(row,"Details",details);
    }
  }
  for (const field of [period,person,query]) field.addEventListener("input",()=>showRecords());
  more.onclick = ()=>showRecords(true);
  el("clearTechDates").onclick = ()=>picker?.clear();
  async function activity(id) {
    if (!modern || !hasRole("admin")) return;
    clearActivity();
    const controller = new AbortController();
    request = controller;
    person.append(...people().map(t=>new Option(t.name,String(t.id))));
    person.value = id == null ? "" : String(id);
    el("technicianActivityTitle").textContent = "Technician Activity";
    el("techActivityScope").hidden = false;
    el("technicianActivityOverlay").style.display = "flex";
    message(log,"Loading execution history…");
    if (typeof flatpickr === "function") {
      picker = flatpickr(el("activityDateRange"),{ mode:"range",dateFormat:"d/m/Y",onChange:()=>showRecords() });
    } else {
      el("activityDateRange").hidden = true;
    }
    try {
      const res = await fetch(API+"/executions",{signal:controller.signal});
      if (!res.ok) throw new Error("Execution history unavailable");
      const data = await res.json();
      if (controller.signal.aborted) return;
      records = data.map(h=>{
        const code = (prefix,value)=>prefix+String(value).padStart(5,"0");
        const parent = h.breakdown_id ? code("BD-",h.breakdown_id) :
          h.scheduled_maintenance_id ? code("SM-",h.scheduled_maintenance_id) :
          h.preventive_package_id ? "PP"+String(h.preventive_package_id).padStart(4,"0") : "";
        return {...h,reference:[parent,"Task #"+h.task_id].filter(Boolean).join(" · ")};
      });
      showRecords();
    } catch (error) {
      if (!controller.signal.aborted) message(log,"Unable to load execution history. Close and reopen to retry.");
    }
  }
  function sync(enabled) {
    if (modern === enabled) return;
    modern = enabled;
    filters.hidden = count.hidden = !modern;
    if (request) closeTechnicianActivity();
    if (modern) reset();
    else if (Array.isArray(state.techniciansData)) renderTechniciansTable();
  }
  return {get modern(){return modern},render,activity,clearActivity,sync};
})();
window.syncTechnicianAppearance = technicianDirectory.sync;
technicianDirectory.sync(document.body.dataset.workspaceTheme === "modern");
