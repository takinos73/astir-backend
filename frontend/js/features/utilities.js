// The preview and the authenticated workspace use the same presentation.
function createUtilitiesPanel(load, loadAssets, saveSystem, saveMapping, profileRequest, initialTarget) {
  const panel = document.createElement("dialog");
  panel.id = "utility-panel";
  panel.setAttribute("aria-labelledby", "utility-title");
  panel.innerHTML = `
    <header><div><small>ASTIR CMMS &nbsp; / &nbsp; UTILITIES</small>
      <h2 id="utility-title">Utility Systems</h2></div>
      <span>Μόνο ανάγνωση</span><button aria-label="Close" type="button">×</button></header>
    <section class="ut-overview">
      <div class="ut-summary"></div>
      <div class="ut-tools"><input type="search" aria-label="Αναζήτηση συστήματος"
        placeholder="Αναζήτηση με όνομα, κωδικό ή περιγραφή…" autofocus>
        <button type="button">↻ &nbsp; Ανανέωση</button></div>
      <div class="ut-status" role="status"></div>
      <div class="ut-grid"></div>
    </section>
    <section class="ut-detail" hidden></section>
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
  // Only static drawing paths are parsed as markup. Registry labels use textContent.
  const paths={
   power:'M14 2 4 14h7l-1 8 10-13h-7z',
   water:'M12 2C10 6 5 10 5 15a7 7 0 0 0 14 0c0-5-5-9-7-13ZM8 15q0 3 3 3',
   fan:'M10 10Q4 1 13 2q6 1 0 8M14 12q11-1 6 7-4 4-8-5M10 13q-4 10-8 2-1-6 8-4M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
   air:'M2 8h13a3 3 0 1 0-3-3M2 12h17a3 3 0 1 1-3 3M2 16h6a3 3 0 1 1-3 3',
   cold:'M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M3 11l4-2-1-4M18 19l-1-4 4-2M3 13l4 2-1 4M18 5l-1 4 4 2',
   hot:'M12 2c1 6-8 9-7 14a7 7 0 0 0 14-2q0-4-4-7l-1 4q-3-2-2-9ZM12 14q-6 7 0 7t0-7',
   gas:'M2 8h20v8H2zM5 6v12M19 6v12M9 8V5h6v3M12 5V2M9 2h6',
   ac:'M2 4h20v10H2zM5 11h14M7 17l-2 3M12 17v4M17 17l2 3',
   box:'M2 5h20v14H2zM5 8h8v8H5zm11 0h3m-3 4h3m-3 3h3M5 19v2m14-2v2',
   area:'M2 9V3h6m8 0h6v6m0 6v6h-6m-8 0H2v-6M7 8h10v8H7z',
   dry:'M5 6a3 3 0 0 1 6 0v12a3 3 0 0 1-6 0zM14 6a3 3 0 0 1 6 0v12a3 3 0 0 1-6 0zM2 10h3m6 0h3m6 0h2'
  };
  const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>';
  const blueprint=`<svg class="art" viewBox="0 0 380 200" stroke-width="1.6" aria-hidden="true">
  <path d="M8 172h360M13 180h345M26 160h187v11H26zM31 49h177v111H31zM31 49l24-14h176l-23 14v111l23-15V35M208 156l23-14M44 161v10m148-10v10M148 49v111M64 49v111M58 67v74M39 59h12v8H39zM157 61h41v28h-41zM162 66h31v13h-31zM162 84h3m4 0h3m4 0h3M157 103h41v43h-41zM78 60h56v85H78z"/>
  <g stroke-width="1">${Array.from({length:14},(_,i)=>'<path d="M83 '+(67+i*5.5)+'h46"/>').join('')}${Array.from({length:6},(_,i)=>'<path d="M162 '+(110+i*6)+'h30"/>').join('')}</g>
  <path d="M232 72h13V24h78v17M232 77h18V29h68v12M313 41h15v6h-15zM287 64q0-18 34-18t34 18v75q0 18-34 18t-34-18zM287 64h68m-68 75h68m-60 12v20h10v-16m32 0v16h10v-20M315 158v7h12M288 94h-18v39h-38M288 99h-13v39h-43M321 76v12m-5-7h10"/>
  <circle cx="321" cy="82" r="13"/><path d="M15 49v110m-5-110h12m-12 110h12M32 20h176m-176-4v8m176-8v8" opacity=".6" stroke-dasharray="4 3"/></svg>`;
  const iconLabels={air:"Αέρας",cold:"Ψύξη",hot:"Θέρμανση",gas:"Αέριο",ac:"Κλιματισμός",
    power:"Ρεύμα",water:"Νερό",fan:"Αερισμός",box:"Γενικό"};
  const symbol = ({icon:chosen,code}) => Object.hasOwn(iconLabels,chosen) ? chosen : ({
    "U-SYS-001":"air", "U-SYS-002":"cold", "U-SYS-003":"hot",
    "U-SYS-004":"gas", "U-SYS-005":"ac"
  })[code] || "box";
  const overview = el(".ut-overview"), detail = el(".ut-detail");
  let selected, assetsRequest, activeKind = "EQUIPMENT";

  let registry, mapping, mappingTab = "LOCATIONS", notice = "";
  let explorer,mode=0,site;
  function back() {
    if (mapping && !mapping.leave()) return;
    mapping = null;
    assetsRequest?.abort();
    assetsRequest = null;
    detail.hidden = true;
    detail.replaceChildren();
    overview.hidden = false;
    panel.classList.remove("ut-expanded");
    const previous = selected;
    selected = null;
    if(explorer){
      explorer.resume();
      if(mode!==0)return;
    }
    const trigger = [...grid.querySelectorAll("button")].find(b => b.dataset.code === previous);
    (trigger || search).focus();
  }

  function showSystem(row,siteCode,target) {
    if (mapping && !mapping.leave()) {
      el("nav select").value = selected;
      return;
    }
    mapping = null;
    assetsRequest?.abort();
    if (selected !== row.code) {
      activeKind = target?.kind==="AREA"?"AREA":"EQUIPMENT";
      mappingTab = target?.kind==="SYSTEM"&&registry?.systemPP?"SYSTEM_PP":target?activeKind:"LOCATIONS";
    }
    explorer?.hide();
    el("#utility-title").textContent="Utility Systems";
    if(siteCode)mappingTab="LOCATIONS";
    selected = row.code;
    overview.hidden = true;
    detail.hidden = false;
    panel.classList.add("ut-expanded");
    panel.scrollTop = 0;
    detail.innerHTML = `
      <nav aria-label="Utility Systems">
        <button type="button" class="ut-back">← &nbsp; All systems</button>
        <select aria-label="Επιλογή συστήματος"></select>
        <div class="ut-choices"></div>
      </nav>
      <div class="ut-main">
        <div class="ut-hero">
          <small></small><h3 tabindex="-1"></h3><p></p><div class="ut-metrics"></div>
        </div>
        <div class="ut-inventory">
          <div class="ut-kinds">
            <button type="button"></button><button type="button"></button>
          </div>
          <div class="ut-tools">
            <input type="search" aria-label="Αναζήτηση εγγραφών">
            <select aria-label="Τοποθεσία"><option value="">All locations</option></select>
            <button type="button">↻ &nbsp; Ανανέωση</button>
          </div>
          <div class="ut-message" role="status"></div><div class="ut-results"></div>
        </div>
      </div>`;
    const get = selector => detail.querySelector(selector);
    get(".ut-back").onclick = back;
    if(mode)get(".ut-back").textContent=mode===1?"← Locations":"← Matrix";
    const jump = get("nav select"), choices = get(".ut-choices");
    for (const system of systems) {
      jump.add(new Option(system.name,system.code,false,system.code === selected));
      const button = put(choices,"button","");
      button.type = "button";
      button.innerHTML = icon(symbol(system));
      put(button,"span",system.name);
      button.setAttribute("aria-pressed",String(system.code === selected));
      button.onclick = () => showSystem(system);
    }
    jump.onchange = () => showSystem(systems.find(s => s.code === jump.value));
    const hero = get(".ut-hero");
    const drawing = symbol(row);
    hero.insertAdjacentHTML("beforeend",drawing === "air" ? blueprint : icon(drawing));
    get(".ut-hero small").textContent = row.code;
    get("h3").textContent = row.name;
    get("h3").focus({preventScroll:true});
    get("p").textContent = row.description || "Χωρίς περιγραφή";
    const metrics = get(".ut-metrics");
    for (const [label,singular,value] of [["Μηχανήματα","Μηχάνημα",row.equipment_count],
      ["Περιοχές","Περιοχή",row.area_count],["Τοποθεσίες","Τοποθεσία",row.location_count]]) {
      const metric = put(metrics,"span","");
      put(metric,"b",value);
      metric.append(" " + (value === 1 ? singular : label));
    }

    const input = get("input"), location = get(".ut-tools select"), results = get(".ut-results");
    const message = get(".ut-message"), again = get(".ut-tools button");
    const kinds = [...detail.querySelectorAll(".ut-kinds button")];
    const equipment = () => activeKind === "EQUIPMENT";
    let items = [], archived = [];
    function renderAssets() {
      results.replaceChildren();
      const matches = items.filter(item => item.kind === activeKind &&
        (!location.value || item.location_code === location.value) &&
        normalize([item.name,item.code,item.equipment_type,item.maker,item.model,item.serial_number,
          item.location_name,item.area_name,item.bounds,item.description].join(" ")).includes(normalize(input.value)));
      if (!matches.length) {
        message.textContent = items.some(item => item.kind === activeKind)
          ? "Δεν βρέθηκαν εγγραφές με αυτά τα φίλτρα."
          : equipment() ? "Δεν έχουν καταχωριστεί μηχανήματα σε αυτό το σύστημα."
                        : "Δεν έχουν καταχωριστεί περιοχές συντήρησης σε αυτό το σύστημα.";
        return;
      }
      message.textContent = matches.length + (matches.length === 1 ? " εγγραφή" : " εγγραφές");
      const table = put(results,"table","");
      const head = table.createTHead().insertRow();
      const labels = equipment() ? ["Equipment","Type / Model","Location / Area"] : ["Maintenance Area","Όρια περιοχής","Location"];
      if (registry?.inventory) {
        labels.push("Ενέργειες");
        table.className="ut-managed";
      }
      labels.forEach(label => put(head,"th",label).scope = "col");
      const body = table.createTBody();
      for (const item of matches) {
        const tr = body.insertRow();
        const cell = tr.insertCell();
        const title = put(cell,"div","");
        title.className = "ut-asset";
        title.innerHTML = icon(!equipment() ? "area" : /dryer|ξηραν/i.test(item.equipment_type) ? "dry" : "box");
        const info = put(title,"div",item.name);
        put(info,"small",[item.code,item.serial_number && "SN "+item.serial_number].filter(Boolean).join(" · "));
        const model = tr.insertCell();
        model.dataset.label = labels[1];
        model.textContent = (equipment() ? item.equipment_type : item.bounds) || "—";
        if (equipment()) put(model,"small",[item.maker,item.model].filter(Boolean).join(" "));
        const place = tr.insertCell();
        place.dataset.label = labels[2];
        place.textContent = item.location_name;
        if (item.area_name) put(place,"small",item.area_name);
        if (registry?.inventory) mapping?.actions(tr.insertCell(),item);
      }
    }
    function chooseKind(kind) {
      activeKind = kind;
      kinds[0].setAttribute("aria-pressed",String(equipment()));
      kinds[1].setAttribute("aria-pressed",String(!equipment()));
      input.placeholder = equipment() ? "Αναζήτηση με όνομα, κωδικό ή SN…" : "Αναζήτηση περιοχής ή ορίων…";
      input.value = location.value = "";
      renderAssets();
    }
    kinds[0].textContent = "Equipment · " + row.equipment_count;
    kinds[1].textContent = "Maintenance Areas · " + row.area_count;
    kinds[0].onclick = () => chooseKind("EQUIPMENT");
    kinds[1].onclick = () => chooseKind("AREA");
    input.oninput = location.onchange = renderAssets;
    again.onclick = () => refresh();
    chooseKind(activeKind);
    if (registry) {
      mapping = window.createUtilityMapping({
        panel, detail, row, systems, registry, icon, put, showSystem, profileRequest, systemIcon:symbol(row),
        tab:mappingTab, notice, setTab:tab=>{mappingTab=tab;},
        selectKind:chooseKind, getItems:()=>items, getArchive:()=>archived, refresh:()=>refresh(),
        save:async data=>{
          const result = await saveMapping(row.code,data);
          if (!panel.open) return;
          notice = data.op === "LINKS" ? "Οι συσχετίσεις αποθηκεύτηκαν." :
            result.code+" · "+({ARCHIVE:"Αρχειοθετήθηκε",RESTORE:"Επανήλθε στην ενεργή απογραφή"}[data.op]||"Αποθηκεύτηκε");
          mapping = null;
          await refresh();
        }
      });
      notice = "";
      if(siteCode){
        const target=[...detail.querySelectorAll("[data-site]")].find(x=>x.dataset.site===siteCode);
        target?.scrollIntoView({block:"center"});
        target?.animate([{background:"var(--tint)"},{background:"transparent"}],1600);
      }
    }
    if (!row.equipment_count && !row.area_count && !registry?.inventory) {
      input.disabled = location.disabled = true;
      return;
    }

    const controller = assetsRequest = new AbortController();
    const timer = setTimeout(() => controller.abort(),12000);
    const controls = [input,location,...kinds];
    controls.forEach(control => control.disabled = true);
    message.textContent = "Φόρτωση εγγραφών…";
    const view = mapping;
    (async () => {
      try {
        const records = await loadAssets?.(controller.signal,row.code,registry?.inventory);
        if (!panel.open || assetsRequest !== controller) return;
        if (!Array.isArray(records)) throw Error();
        items = records.filter(r=>!r.archived_at);
        archived = records.filter(r=>r.archived_at);
        const places = new Map(items.map(item => [item.location_code,item.location_name]));
        for (const [code,name] of places) location.add(new Option(name,code));
        controls.forEach(control => control.disabled = false);
        view?.loaded();
        renderAssets();
        if(target&&target.kind!=="SYSTEM"){
          const item=items.find(i=>i.kind===target.kind&&i.code===target.code);
          if(!item)message.textContent="Η εγγραφή δεν είναι πλέον διαθέσιμη.";
          else if(view?.openProfile)view.openProfile(item);
          else window.openUtilityProfile({panel,row,item,items,systemIcon:symbol(row),icon,put,readOnly:true,
            button(parent,text,fn,cls){
              const b=put(parent,"button",text);
              b.type="button";b.onclick=fn;b.className=cls||"";return b;
            }});
        }
      } catch (error) {
        if (assetsRequest === controller) view?.failed();
        if (assetsRequest === controller) message.textContent = [401,403].includes(error.status)
          ? "Απαιτείται νέα σύνδεση ως Admin." : "Η αναλυτική λίστα δεν είναι διαθέσιμη. Δοκίμασε Ανανέωση.";
      } finally { clearTimeout(timer); }
    })();
  }

  let canManage = false, editor, add;
  function editSystem(row) {
    if (!canManage || !saveSystem) return;
    if (!editor) {
      panel.insertAdjacentHTML("beforeend", `
        <dialog class="ut-editor" aria-labelledby="ut-editor-title">
          <form novalidate>
           <header><div><small>UTILITIES &nbsp; / &nbsp; ADMIN</small><h2 id="ut-editor-title"></h2></div>
            <button type="button" aria-label="Κλείσιμο">×</button></header>
           <section>
            <div class="ut-identity">
             <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/></svg>
             <div><b></b><span></span></div>
            </div>
            <div><label>Όνομα συστήματος *<input name="systemName" maxlength="160" required autofocus placeholder="π.χ. Water Treatment" aria-describedby="ut-error"></label>
             <div id="ut-error" class="ut-error" role="alert"></div></div>
            <label>Περιγραφή <span class="ut-optional">· προαιρετική</span>
             <textarea name="description" rows="3" maxlength="2000" placeholder="Τι εξυπηρετεί και ποιον εξοπλισμό περιλαμβάνει;"></textarea>
            </label>
            <fieldset class="ut-icons" hidden><legend>Εικονίδιο συστήματος</legend><div></div></fieldset>
            <div class="ut-hint">Οι αλλαγές καταγράφονται στο ιστορικό του συστήματος.</div>
           </section>
           <footer><button type="button">Ακύρωση</button><button class="ut-primary" type="submit"></button></footer>
          </form>
         </dialog>`);
      editor = el(".ut-editor");
    }
    const form = editor.querySelector("form");
    const name = form.elements.systemName, description = form.elements.description;
    const error = el("#ut-error"), submit = editor.querySelector("[type=submit]");
    const label = row ? "Αποθήκευση" : "Δημιουργία";
    el("#ut-editor-title").textContent = row ? "Edit System" : "New System";
    el(".ut-identity b").textContent = row?.code || "Αυτόματος κωδικός";
    el(".ut-identity span").textContent = row ? "Ο κωδικός παραμένει σταθερός." : "Ο κωδικός U-SYS αποδίδεται κατά τη δημιουργία.";
    name.value = row?.name || "";
    description.value = row?.description || "";
    const picker=form.querySelector(".ut-icons");
    const choices=picker.querySelector("div");
    picker.hidden=!registry?.inventory;
    choices.replaceChildren();
    let selectedIcon=row?.icon??null;
    if (!picker.hidden) {
      for (const [key,label] of Object.entries({"":"Αυτόματο",...iconLabels})) {
        const option=put(choices,"button","");
        option.type="button";
        option.innerHTML=icon(key||symbol({code:row?.code}));
        option.append(label);
        option.setAttribute("aria-pressed",String((key||null)===selectedIcon));
        option.onclick=()=>{
          selectedIcon=key||null;
          for(const choice of choices.children) choice.setAttribute("aria-pressed",String(choice===option));
        };
      }
    }
    error.textContent = "";
    submit.textContent = label;
    submit.disabled = false;
    editor.oncancel = event => { if (form.inert) event.preventDefault(); };
    for (const button of editor.querySelectorAll("header button, footer [type=button]")) button.onclick = () => editor.close();
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.inert || submit.disabled) return;
      const data = {name:name.value.trim().replace(/\s+/g," "), description:description.value.trim()};
      if (!picker.hidden) {
        data.icon=selectedIcon;
        if(row)data.revision=row.revision;
      }
      if (!data.name) {
        error.textContent = "Συμπλήρωσε το όνομα του συστήματος.";
        return name.focus();
      }
      if (row) {
        data.previous = {name:row.name,description:row.description};
        if (row.name === data.name && (row.description || "") === data.description && selectedIcon===(row.icon??null)) {
          editor.close();
          return;
        }
      }
      error.textContent = "";
      form.inert = true;
      submit.textContent = "Αποθήκευση…";
      try {
        const saved = await saveSystem(row?.code,data);
        if (!panel.open) return;
        editor.close();
        search.value = "";
        await refresh(saved.code);
      } catch (failure) {
        const duplicate = failure.reason === "duplicate";
        submit.disabled = !duplicate && failure.status !== 400;
        error.textContent = duplicate ? "Υπάρχει ήδη σύστημα με αυτό το όνομα." :
          failure.reason === "stale" ? "Η εγγραφή άλλαξε. Κλείσε τη φόρμα και πάτησε Ανανέωση." :
          [401,403].includes(failure.status) ? "Απαιτείται νέα σύνδεση ως Admin." :
          failure.status === 400 ? "Έλεγξε το όνομα και την περιγραφή." :
          "Η αποθήκευση δεν επιβεβαιώθηκε. Κλείσε τη φόρμα και πάτησε Ανανέωση πριν δοκιμάσεις ξανά.";
      } finally {
        form.inert = false;
        submit.textContent = label;
        if (editor.open) name.focus();
      }
    };
    editor.showModal();
  }

  function render() {
    grid.replaceChildren();
    const matches = systems.filter(row => normalize([row.code,row.name,row.description].join(" ")).includes(normalize(search.value)));
    status.textContent = !systems.length ? "Δεν υπάρχουν ενεργά συστήματα." :
      !matches.length ? "Δεν βρέθηκε σύστημα. Δοκίμασε άλλη αναζήτηση." : matches.length + " από " + systems.length + " συστήματα";
    for (const row of matches) {
      const card = put(grid,"article","");
      const badge = put(card,"small",row.code);
      badge.insertAdjacentHTML("afterbegin",icon(symbol(row)));
      put(card,"h3",row.name);
      put(card,"p",row.description || "Χωρίς περιγραφή");
      const counts = put(card,"div","");
      for (const [label,key] of [["Μηχανήματα","equipment_count"],["Περιοχές","area_count"],["Τοποθεσίες","location_count"]]) {
        const metric = put(counts,"span",label);
        put(metric,"b",row[key]);
      }
      const open = put(card,"button","System View →");
      open.dataset.code = row.code;
      open.type = "button";
      open.setAttribute("aria-label","System View · " + row.name);
      open.onclick = () => showSystem(row);
      if (canManage) {
        const edit = put(card,"button","");
        edit.className = "ut-edit";
        edit.type = "button";
        edit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4"/></svg>Edit';
        edit.setAttribute("aria-label","Edit · " + row.name);
        edit.onclick = () => editSystem(row);
      }
    }
  }
  async function refresh(savedCode) {
    explorer?.dispose();
    explorer=null;
    add?.remove();
    canManage = false;
    el("header span").textContent = "Μόνο ανάγνωση";
    request?.abort();
    assetsRequest?.abort();
    assetsRequest = null;
    overview.hidden = false;
    detail.hidden = true;
    detail.replaceChildren();
    panel.classList.remove("ut-expanded");
    const controller = request = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    search.disabled = reload.disabled = true;
    grid.replaceChildren();
    summary.replaceChildren();
    systems = [];
    status.textContent = "Φόρτωση συστημάτων…";
    try {
      const result = await load(controller.signal);
      const rows = Array.isArray(result) ? result : result.systems;
      if (request !== controller || !panel.open) return;
      if (!Array.isArray(rows)) throw Error();
      systems = rows;
      canManage = !!saveSystem && result.canManageSystems === true;
      registry = canManage && saveMapping && window.createUtilityMapping && result.registry;
      if (canManage) {
        el("header span").textContent = "Admin";
        add = put(reload.parentElement,"button","＋ New System");
        add.className = "ut-primary ut-add";
        add.onclick = () => editSystem(null);
      }
      for (const [label,count] of [["Ενεργά συστήματα",rows.length],
        ["Μηχανήματα",rows.reduce((n,r)=>n+r.equipment_count,0)],
        ["Περιοχές συντήρησης",rows.reduce((n,r)=>n+r.area_count,0)]]) {
        put(put(summary,"div",label),"strong",count);
      }
      render();
      if(registry?.inventory && window.createUtilitiesExplorer && window.openUtilityProfile && window.renderUtilityMatrix){
        explorer=window.createUtilitiesExplorer({
          panel,overview,systems,registry,put,icon,symbol,normalize,loadAssets,profileRequest,showSystem,
          refresh:()=>refresh(),mode,site,suspended:rows.some(s=>s.code===selected),
          update:(next,code)=>{mode=next;site=code}
        });
      }else{
        mode=0;
        el("#utility-title").textContent="Utility Systems";
      }
      if (result.registry === null) status.textContent += " · Οι συσχετίσεις δεν είναι διαθέσιμες. Δοκίμασε Ανανέωση.";
      if (registry?.inventory===false) status.textContent += " · Η διαχείριση απογραφής δεν είναι διαθέσιμη.";
      if (!registry?.inventory && mappingTab==="ARCHIVE") mappingTab="LOCATIONS";
      search.disabled = false;
      if (savedCode) {
        status.textContent = savedCode + " · Αποθηκεύτηκε";
        const card = [...grid.querySelectorAll("[data-code]")].find(b=>b.dataset.code === savedCode)?.closest("article");
        if (card) {
          card.classList.add("ut-saved");
          card.scrollIntoView({block:"center"});
          card.querySelector(".ut-edit")?.focus({preventScroll:true});
          setTimeout(()=>card.classList.remove("ut-saved"),2500);
        }
      }
      const target=initialTarget;
      initialTarget=null;
      const current = systems.find(row => row.code === (target?.system_code||selected));
      if (current) showSystem(current,null,target);
      else if(target)status.textContent="Το σύστημα δεν είναι πλέον διαθέσιμο.";
      else selected = null;
    } catch (error) {
      if (request === controller) selected = null;
      if (request === controller) status.textContent = [401,403].includes(error.status)
        ? "Απαιτείται νέα σύνδεση ως Admin." : (notice ? notice+" " : "")+"Αδυναμία φόρτωσης Utilities. Δοκίμασε ξανά με Ανανέωση.";
      notice = "";
    } finally {
      clearTimeout(timer);
      if (request === controller) reload.disabled = false;
    }
  }
  search.oninput = render;
  reload.onclick = () => refresh();
  el("header button").onclick = () => { if (!mapping || mapping.leave()) panel.close(); };
  panel.oncancel = event => { if (mapping && !mapping.leave()) event.preventDefault(); };
  panel.onclose = () => {
    explorer?.dispose();
    editor?.close();
    request?.abort();
    assetsRequest?.abort();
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
  const savedKey = "astir.utilities.browser";
  let entry, panel, auth, workspace, dashboard;
  function clear(forget=false) {
    // A delayed response from another tab must not discard a newer login.
    if(forget)try{
      if(JSON.parse(localStorage.getItem(savedKey))?.token===auth?.token)localStorage.removeItem(savedKey);
    }catch{}
    document.getElementById("utilities-session-notice")?.remove();
    workspace?.dispose();
    dashboard?.dispose();
    dashboard=null;
    workspace=null;
    entry?.remove();
    panel?.close();
    auth = null;
    try { sessionStorage.removeItem(key); } catch {}
  }
  function allowed() {
    return auth && ["admin","planner","technician"].includes(auth.role) &&
      window.currentUserRole === auth.role && document.body.dataset.role === auth.role &&
      localStorage.getItem("cmmsRole") === auth.role && localStorage.getItem("cmmsTechnicianId") === auth.id;
  }
  function show(session) {
    auth = session;
    if (!allowed()) return clear();
    const team=session.role!=="admin";
    const active=()=>auth===session&&allowed();
    const assign=async body=>{
      if(!active()||!["admin","planner"].includes(session.role))throw Error();
      const response=await fetch(API+"/api/utilities/workspace/assignments",{
        method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),body:JSON.stringify(body),
        headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.token}
      });
      if(!response.ok)throw Object.assign(Error(),{status:response.status});
      return (await response.json()).receipt;
    };
    const readWorkspace=async(signal,history,query="")=>{
      try{
        const result=await read(signal,"?history="+Number(history)+(query?"&"+query:""),"/workspace");
        if(!history&&result.assignments===true){
          try{result.assignments=await read(signal,"","/workspace/assignments")}
          catch{result.assignments=null}
        }
        return result;
      }
      catch(err){
        if((team||session.unifiedDefault)&&auth===session&&[401,403,404].includes(err.status)){
          clear(err.status===401);
          const tab=document.getElementById("tab-tasks");
          if(tab&&session.unifiedDefault){
            const notice=document.createElement("p");
            notice.id="utilities-session-notice";
            notice.setAttribute("role","status");
            notice.textContent="Εμφανίζονται μόνο εργασίες Production. Για τα Utilities κάνε ξανά σύνδεση.";
            tab.prepend(notice);
          }
        }
        throw err;
      }
    };
    entry = document.createElement("button");
    entry.type = "button";
    entry.id = "utilities-open";
    entry.textContent = "⚡  Utilities";
    entry.setAttribute("aria-haspopup","dialog");
    const read = async (signal,path = "",base="/systems") => {
        if(!active())throw Object.assign(Error(),{status:403});
        const response = await fetch(API + "/api/utilities" + base + path, {
          signal, cache:"no-store", redirect:"error", headers:{ Authorization:"Bearer " + session.token }
        });
        if (!response.ok) throw Object.assign(Error(), {status:response.status});
        return response.json();
      };
      const write = async (code,data,mapping=false) => {
          if (!allowed() || auth !== session) throw Object.assign(Error(),{status:403});
          const response = await fetch(API + "/api/utilities/systems" + (code ? "/" + encodeURIComponent(code) : "") + (mapping?"/mapping":""), {
            method:code && !mapping ? "PATCH" : "POST", redirect:"error", signal:AbortSignal.timeout(15000),
            headers:{"Content-Type":"application/json",Authorization:"Bearer " + session.token},
            body:JSON.stringify(data)
          });
          const result = await response.json().catch(()=>null);
          if (!response.ok || !result?.code) throw Object.assign(Error(),{status:response.status,reason:result?.error});
          return result;
      };
    const request=async (system,asset,data,signal,orders)=>{
          if(!allowed()||auth!==session)throw Object.assign(Error(),{status:403});
          const suffix=orders?.equipmentHistory?"/equipment-history":
            orders?.breakdowns?"/breakdowns"+(data?"":"?page="+orders.page+"&history="+Number(orders.history)):
            orders?.preventive?"/preventive"+(data?"":"?page="+orders.page+"&kind="+encodeURIComponent(orders.kind)):
            orders?"/planned"+(data?"":"?page="+orders.page+"&history="+Number(orders.history)):"/profile";
          const path="/"+encodeURIComponent(system)+"/assets/"+encodeURIComponent(asset)+suffix;
          if(orders?.pdf){
            const url=API+"/api/utilities/systems"+path+"&pdf="+encodeURIComponent(orders.pdf)+"&cycle="+orders.cycle;
            const response=await fetch(url,{signal,cache:"no-store",redirect:"error",headers:{Authorization:"Bearer "+session.token}});
            if(!response.ok||!response.headers.get("content-type")?.startsWith("application/pdf"))throw Error();
            const file=await response.blob();
            if(!active())throw Error();
            return file;
          }
          if(!data)return read(signal,path);
          const response=await fetch(API+"/api/utilities/systems"+path,{
            method:orders?"POST":"PATCH",redirect:"error",signal,body:JSON.stringify(data),
            headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.token}
          });
          if(!response.ok)throw Object.assign(Error(),{status:response.status,reason:(await response.json().catch(()=>null))?.error});
          if(orders&&active())workspace?.clearHistoryCache();
          return response.json();
    };
    if(session.dashboardPreview){
      dashboard=window.mountUnifiedDashboard?.(active,signal=>read(signal,"","/dashboard"),{role:session.role,openUtility:openPanel});
    }
    if(team){
      if(session.unified&&(session.readOnly||session.plannerTasks||session.technicianDone)){
        workspace=window.mountUnifiedTasks?.({active,assign,role:session.role,load:readWorkspace,unifiedDefault:session.unifiedDefault,
          plannerTasks:session.plannerTasks,technicianDone:session.technicianDone,
          request:session.plannerTasks||session.technicianDone?request:undefined});
      }
      if(session.role!=="planner")return;
    }
    function openPanel(target) {
      if (!active()) return clear();
      panel = createUtilitiesPanel(
        read,
        async (signal,code,inventory) => (await read(signal,"/" + encodeURIComponent(code) + "/assets"+(inventory?"?inventory=1":""))).assets,
        team?null:write, team?null:(code,data)=>write(code,data,true),team?null:request,target);
    }
    entry.onclick=()=>openPanel();
    menu.append(entry);
    if(!team&&session.unified===true&&window.mountUnifiedTasks){
      workspace=window.mountUnifiedTasks({active,assign,request,unifiedDefault:session.unifiedDefault,
        role:session.role,load:readWorkspace});
    }
  }
  window.astirUtilities = {
    login(data) {
      clear();
      try { localStorage.removeItem(savedKey); } catch {}
      if(data.utilitiesSessionUnavailable){
        const notice=document.createElement("p");
        notice.id="utilities-session-notice";
        notice.setAttribute("role","alert");
        notice.textContent="Σύνδεση μόνο στο Production. Τα Utilities δεν είναι διαθέσιμα. Δοκίμασε ξανά σύνδεση.";
        menu.after(notice);
        return;
      }
      const plannerTasks=data.role==="planner"&&data.utilitiesPlannerTasks===true;
      const technicianDone=data.role==="technician"&&data.utilitiesTechnicianDone===true;
      if (!data.utilitiesToken || (data.role!=="admin"&&!plannerTasks&&!technicianDone&&data.utilitiesReadOnly!==true)) return;
      const session = {role:data.role, plannerTasks, technicianDone, readOnly:data.utilitiesReadOnly===true, token:data.utilitiesToken,
        id:String(data.technician_id), unified:data.unifiedTasks===true, unifiedDefault:data.unifiedDefault===true,
        dashboardPreview:data.dashboardPreview===true};
      // Durable mode stores the public selector only. Never persist a bearer
      // credential from the legacy server outside sessionStorage.
      if(data.utilitiesPersistent===true){
        try { localStorage.setItem(savedKey,JSON.stringify({...session,persistent:true})); } catch {}
      }else{
        try { sessionStorage.setItem(key,JSON.stringify(session)); } catch {}
      }
      show(session);
    },
    logout() {
      const token = auth?.token;
      clear(true);
      if (token) fetch(API + "/api/utilities/session", {
        method:"DELETE", keepalive:true, redirect:"error", headers:{Authorization:"Bearer " + token}
      }).catch(()=>{});
    }
  };
  window.addEventListener("storage", event => {
    if (auth && (event.key===savedKey || !allowed())) clear();
  });
  window.addEventListener("load", () => {
    try {
      const browser = JSON.parse(localStorage.getItem(savedKey));
      const saved = browser?.persistent===true?browser:JSON.parse(sessionStorage.getItem(key));
      if (!auth && saved?.token) show({role:"admin",...saved});
    } catch {}
  });
})();
