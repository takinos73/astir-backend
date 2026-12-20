// The original form controls remain the source of truth for all PDF generators.
(() => {
  const el = id => document.getElementById(id);
  const panel = el("tab-reports");
  if (!panel) return;
  const type = el("reportType");
  const tech = el("reportTechnician");
  const status = el("reportStatus");
  const all = el("reportLineAll");
  const lineOptions = el("reportLineOptions");
  const range = el("reportDateRange");
  const generate = el("generatePdfBtn");
  const config = {
    status: ["Κατάσταση εργασιών","Η περίοδος αφορά την προθεσμία κάθε εργασίας.",
      "M5 4h14v17H5z M9 2h6v4H9z M8 11l2 2 5-5 M9 17h6"],
    overdue: ["Εκπρόθεσμες εργασίες","Ανοιχτές εργασίες με προθεσμία πριν από σήμερα, ανεξάρτητα από την περίοδο.",
      "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2"],
    technician: ["Ολοκληρώσεις ανά τεχνικό","Η περίοδος αφορά την ημερομηνία εκτέλεσης.",
      "M15 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M3 21v-2a6 6 0 0 1 6-5h4 M15 18l2 2 5-6"],
    nonplanned: ["Βλάβες και αποκαταστάσεις","Η περίοδος αφορά την έναρξη της βλάβης. Ο τεχνικός φιλτράρει τις ολοκληρωμένες εργασίες αποκατάστασης.",
      "M2 12h5l3-9 4 18 3-9h5"],
    kpi: ["Δείκτες συντήρησης","Δείκτες συντήρησης για την επιλεγμένη περίοδο και τις γραμμές.",
      "M3 3v18h18 M8 17v-6 M13 17V5 M18 17V9"]
  };
  const cards = document.createElement("nav");
  cards.className = "audit-types";
  cards.setAttribute("aria-label","Report Type");
  for (const option of type.options) {
    const [description,,path] = config[option.value];
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.report = option.value;
    button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>
      <strong></strong><small>${description}</small>`;
    button.querySelector("strong").textContent = option.text;
    button.onclick = () => {
      type.value = option.value;
      type.dispatchEvent(new Event("change",{bubbles:true}));
    };
    cards.append(button);
  }
  const preview = document.createElement("aside");
  preview.className = "audit-summary";
  preview.setAttribute("aria-live","polite");
  preview.innerHTML = '<header>PREVIEW · PDF<h3></h3></header><dl></dl><p></p>';
  const lines = document.createElement("div");
  lines.className = "audit-lines";
  const prompt = document.createElement("h3");
  prompt.textContent = "Report filters";
  const snapshot = document.createElement("p");
  snapshot.textContent = "Current overdue · " + config.overdue[1];
  const grid = panel.querySelector(".reports-grid");
  const additions = [cards,preview,lines,prompt,snapshot];
  additions.forEach(item=>item.hidden=true);
  panel.querySelector(".reports-card").before(cards);
  el("reportsPreview").before(preview);
  el("reportLineMulti").after(lines);
  grid.prepend(prompt,snapshot);
  let modern = false;
  const lineInputs = () => [all,...lineOptions.querySelectorAll(".report-line-option")];
  function buildLines() {
    if (!modern) return;
    const inputs = lineInputs();
    lines.replaceChildren();
    for (const input of inputs) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = input === all ? "ALL" : input.value;
      button.onclick = () => {
        if (input === all) {
          inputs.forEach(box=>box.checked = box === all);
        } else {
          input.checked = !input.checked;
          all.checked = !inputs.some(box=>box !== all && box.checked);
        }
        inputs.forEach(box=>box.disabled=false);
        updateReportLineButton();
        refresh();
      };
      lines.append(button);
    }
    refresh();
  }
  function refresh() {
    if (!modern) return;
    const key = type.value;
    const overdue = key === "overdue";
    const showTech = key === "technician" || key === "nonplanned";
    panel.dataset.auditType = key;
    snapshot.hidden = !overdue;
    for (const button of cards.children) {
      button.setAttribute("aria-pressed",button.dataset.report === key);
    }
    const selected = getSelectedReportLines();
    lineInputs().forEach((box,i)=>lines.children[i]?.setAttribute("aria-pressed",box.checked));
    const from = el("dateFrom").value;
    const to = el("dateTo").value;
    const partial = range.classList.contains("active") && range._flatpickr?.selectedDates.length !== 2;
    const valid = overdue || (from && to && from <= to && !partial);
    generate.disabled = !valid || !selected.length;
    const date = value => value.split("-").reverse().join("/");
    const fields = [
      ["Period",overdue ? "Current overdue" : valid ? date(from)+" – "+date(to) : "Επίλεξε πλήρη περίοδο"],
      ["Lines",all.checked ? "ALL" : selected.join(", ") || "Επίλεξε γραμμή"]
    ];
    if (key === "status") fields.push(["Status",status.selectedOptions[0].text]);
    if (showTech) fields.push(["Technician",tech.selectedOptions[0]?.text || "All Technicians"]);
    if (key === "technician") fields.push(["Detailed tasks",el("reportIncludeDetails").checked ? "Yes" : "No"]);
    preview.querySelector("h3").textContent = type.selectedOptions[0].text;
    preview.querySelector("p").textContent = config[key][1];
    const dl = preview.querySelector("dl");
    dl.replaceChildren();
    for (const [label,value] of fields) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      dl.append(dt,dd);
    }
  }
  panel.addEventListener("change",refresh);
  panel.addEventListener("click",event=>{
    if (!modern) return;
    if (event.target.closest(".report-period-btn")) {
      range._flatpickr?.clear(false);
      refresh();
    }
    if (event.target.closest("#resetReportBtn")) {
      tech.value = "all";
      el("reportIncludeDetails").checked = false;
      lines.firstElementChild?.click();
      panel.querySelector('[data-period="this_month"]').click();
      refresh();
    }
  });
  const observer = new MutationObserver(buildLines);
  window.syncAuditReportAppearance = enabled => {
    if (modern === enabled) return;
    modern = enabled;
    additions.forEach(item=>item.hidden=!enabled);
    if (enabled) {
      observer.observe(lineOptions,{childList:true});
      observer.observe(tech,{childList:true});
      el("reportLineMenu").style.display = "none";
      if (!getSelectedReportLines().length) all.checked = true;
      buildLines();
    } else {
      observer.disconnect();
      delete panel.dataset.auditType;
      generate.disabled = false;
      if (type.value !== "technician") tech.value = "all";
    }
  };
  document.addEventListener("DOMContentLoaded",()=>{
    range._flatpickr?.config.onClose.push(refresh);
    window.syncAuditReportAppearance(document.body.matches('.cmms-authenticated[data-role="admin"]') &&
      el("incidentTheme")?.disabled === false);
  });
})();
