// The preview and the authenticated workspace use the same presentation.
function createUtilitiesPanel(load) {
  const panel = document.createElement("dialog");
  panel.id = "utility-panel";
  panel.setAttribute("aria-labelledby", "utility-title");
  panel.innerHTML = `
    <header><div><small>ASTIR CMMS &nbsp; / &nbsp; UTILITIES</small>
      <h2 id="utility-title">Utility Systems</h2></div>
      <span>Μόνο ανάγνωση</span><button aria-label="Close" type="button">×</button></header>
    <section>
      <div class="ut-summary"></div>
      <div class="ut-tools"><input type="search" aria-label="Αναζήτηση συστήματος"
        placeholder="Αναζήτηση με όνομα, κωδικό ή περιγραφή…" autofocus>
        <button type="button">↻ &nbsp; Ανανέωση</button></div>
      <div class="ut-status" role="status"></div>
      <div class="ut-grid"></div>
    </section>
    <footer>Οι μετρήσεις αφορούν ενεργές καταχωρίσεις στο Utilities. Η απογραφή του Production παραμένει χωριστή.</footer>`;
  document.body.append(panel);
  const el = selector => panel.querySelector(selector);
  const grid = el(".ut-grid"), search = el("input"), reload = el(".ut-tools button");
  const status = el(".ut-status"), summary = el(".ut-summary");
  let systems = [], request;
  function put(parent, tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    parent.append(node);
    return node;
  }
  const normalize = value => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").trim();
  function render() {
    grid.replaceChildren();
    const matches = systems.filter(row => normalize([row.code,row.name,row.description].join(" ")).includes(normalize(search.value)));
    status.textContent = !systems.length ? "Δεν υπάρχουν ενεργά συστήματα." :
      !matches.length ? "Δεν βρέθηκε σύστημα. Δοκίμασε άλλη αναζήτηση." : matches.length + " από " + systems.length + " συστήματα";
    for (const row of matches) {
      const card = put(grid,"article","");
      put(card,"small",row.code);
      put(card,"h3",row.name);
      put(card,"p",row.description || "Χωρίς περιγραφή");
      const counts = put(card,"div","");
      for (const [label,key] of [["Μηχανήματα","equipment_count"],["Περιοχές","area_count"],["Τοποθεσίες","location_count"]]) {
        const metric = put(counts,"span",label);
        put(metric,"b",row[key]);
      }
    }
  }
  async function refresh() {
    request?.abort();
    const controller = request = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    search.disabled = reload.disabled = true;
    grid.replaceChildren();
    summary.replaceChildren();
    systems = [];
    status.textContent = "Φόρτωση συστημάτων…";
    try {
      const rows = await load(controller.signal);
      if (request !== controller || !panel.open) return;
      if (!Array.isArray(rows)) throw Error();
      systems = rows;
      for (const [label,count] of [["Ενεργά συστήματα",rows.length],
        ["Μηχανήματα",rows.reduce((n,r)=>n+r.equipment_count,0)],
        ["Περιοχές συντήρησης",rows.reduce((n,r)=>n+r.area_count,0)]]) {
        put(put(summary,"div",label),"strong",count);
      }
      render();
      search.disabled = false;
    } catch (error) {
      if (request === controller) status.textContent = [401,403].includes(error.status)
        ? "Απαιτείται νέα σύνδεση ως Admin." : "Αδυναμία φόρτωσης Utilities. Δοκίμασε ξανά με Ανανέωση.";
    } finally {
      clearTimeout(timer);
      if (request === controller) reload.disabled = false;
    }
  }
  search.oninput = render;
  reload.onclick = refresh;
  el("header button").onclick = () => panel.close();
  panel.onclose = () => {
    request?.abort();
    request = null;
    panel.remove();
  };
  panel.showModal();
  refresh();
  return panel;
}

(() => {
  const menu = document.querySelector(".main-tabs");
  if (!menu) return;
  const key = "astir.utilities.session";
  let entry, panel, auth;
  function clear() {
    entry?.remove();
    panel?.close();
    auth = null;
    try { sessionStorage.removeItem(key); } catch {}
  }
  function allowed() {
    return auth && window.currentUserRole === "admin" && document.body.dataset.role === "admin" &&
      localStorage.getItem("cmmsRole") === "admin" && localStorage.getItem("cmmsTechnicianId") === auth.id;
  }
  function show(session) {
    auth = session;
    if (!allowed()) return clear();
    entry = document.createElement("button");
    entry.type = "button";
    entry.id = "utilities-open";
    entry.textContent = "⚡  Utilities";
    entry.setAttribute("aria-haspopup","dialog");
    entry.onclick = () => {
      if (!allowed()) return clear();
      panel = createUtilitiesPanel(async signal => {
        const response = await fetch(API + "/api/utilities/systems", {
          signal, cache:"no-store", redirect:"error", headers:{ Authorization:"Bearer " + auth.token }
        });
        if (!response.ok) throw Object.assign(Error(), {status:response.status});
        return (await response.json()).systems;
      });
    };
    menu.append(entry);
  }
  window.astirUtilities = {
    login(data) {
      clear();
      if (data.role !== "admin" || !data.utilitiesToken) return;
      const session = {token:data.utilitiesToken, id:String(data.technician_id)};
      try { sessionStorage.setItem(key,JSON.stringify(session)); } catch {}
      show(session);
    },
    logout() {
      const token = auth?.token;
      clear();
      if (token) fetch(API + "/api/utilities/session", {
        method:"DELETE", keepalive:true, redirect:"error", headers:{Authorization:"Bearer " + token}
      }).catch(()=>{});
    }
  };
  window.addEventListener("storage", () => { if (auth && !allowed()) clear(); });
  window.addEventListener("load", () => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (!auth && saved?.token) show(saved);
    } catch {}
  });
})();
