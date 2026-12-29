// Phase 7.7. Reuse the original controls, including their listeners and visibility rules.
(() => {
  const menu = document.querySelector(".app-shell > .main-tabs");
  if (!menu || !getComputedStyle(menu).getPropertyValue("--navigation-ready")) return;
  const shell = menu.parentElement;
  const mobile = matchMedia("(max-width: 1050px)");
  const groups = [
    ["Overview", ["dashboard", "management"]],
    ["Maintenance", ["tasks", "breakdowns", "maintenance-reports"]],
    ["Asset Management", ["assets", "utilities"]],
    ["Planning", ["library", "technicians"]],
    ["Reports & Documents", ["reports", "docs"]]
  ];
  const aliases = { assets: "Production", library: "Preventive Library", docs: "Documents" };
  const paths = {
    utilities: "M14 2 4 14h7l-1 8 10-13h-7z",
    group: "M6 9l6 6 6-6",
    rail: "M3 4h18v16H3zM9 4v16m7-11-3 3 3 3",
    restore: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
    mobile: "M3 5h18M3 12h18M3 19h18"
  };
  let key, enabled, compact, drawer, toggle, rail, assetList, tip, trail;
  const originals = new Map();
  const sections = [];
  const folded = new Set();

  function pref(name, value) {
    try {
      if (value === undefined) return localStorage.getItem(key + name);
      localStorage.setItem(key + name, value);
    } catch { /* Preferences are optional. */ }
  }

  function control(parent, name, label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "wn-" + name;
    button.setAttribute("aria-label", label);
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg><span></span>';
    button.lastChild.textContent = label;
    button.onclick = action;
    parent.append(button);
    return button;
  }

  function move(button, list, id) {
    if (!button || originals.has(button)) return;
    const anchor = document.createComment(id);
    button.before(anchor);
    const text = [...button.childNodes].find(n => n.nodeType === 3 && n.data.trim());
    const label = id === "utilities" ? "Utilities" : aliases[id] || text?.data.trim();
    originals.set(button, {anchor, text, value:text?.data, aria:button.getAttribute("aria-label")});
    if (text && label) text.data = label;
    if (label) button.setAttribute("aria-label", label);
    if (id === "utilities") {
      const icon = menu.querySelector('[data-tab="assets"] .menu-icon').cloneNode(true);
      icon.querySelector("path").setAttribute("d", paths.utilities);
      button.prepend(icon);
    }
    list.append(button);
  }

  function layout() {
    if (!enabled) return;
    tip.hidden = true;
    const small = mobile.matches;
    const mini = compact && !small;
    shell.classList.toggle("wn-mini", mini);
    rail.setAttribute("aria-expanded", String(!mini));
    rail.setAttribute("aria-label", mini ? "Expand menu" : "Collapse menu");
    toggle.setAttribute("aria-expanded", String(!drawer.hidden));
    const active = menu.querySelector(".main-tab.active");
    const caption = active?.getAttribute("aria-label") || "Menu";
    const group = sections.find(s => s.list.contains(active));
    const path = group ? group.title + " › " + caption : caption;
    if (toggle.lastChild.textContent !== path) toggle.lastChild.textContent = path;
    trail.hidden = !group;
    if (group) {
      trail.firstChild.textContent = "ASTIR CMMS  ›  " + group.title + "  ›  ";
      trail.lastChild.textContent = caption;
    }
    for (const {title, list, heading, section} of sections) {
      const open = mini || !folded.has(title);
      heading.setAttribute("aria-expanded", String(open));
      list.hidden = !open;
      section.hidden = ![...list.children].some(b => getComputedStyle(b).display !== "none");
      heading.classList.toggle("wn-current", !open && list.contains(active));
    }
  }

  function mount() {
    enabled = true;
    shell.classList.add("wn-active");
    trail = document.createElement("div");
    trail.className = "wn-trail";
    trail.append(document.createElement("span"), document.createElement("strong"));
    menu.after(trail);
    tip = document.createElement("div");
    tip.id = "wn-tip";
    tip.hidden = true;
    document.body.append(tip);
    toggle = control(menu, "mobile", "Menu", () => { drawer.hidden = !drawer.hidden; layout(); });
    drawer = document.createElement("div");
    drawer.id = "wn-drawer";
    toggle.setAttribute("aria-controls", drawer.id);
    menu.append(drawer);
    const nav = document.createElement("nav");
    nav.setAttribute("aria-label", "Maintenance navigation");
    drawer.append(nav);
    for (const [title, ids] of groups) {
      const section = document.createElement("section");
      nav.append(section);
      const heading = control(section, "group", title, () => {
        if (folded.has(title)) folded.delete(title);
        else folded.add(title);
        layout();
      });
      const list = document.createElement("div");
      list.id = "wn-" + ids[0];
      heading.setAttribute("aria-controls", list.id);
      section.append(list);
      sections.push({title, section, heading, list});
      for (const id of ids) {
        if (id === "utilities") assetList = list;
        move(menu.querySelector(id === "utilities" ? "#utilities-open" : '[data-tab="' + id + '"]'), list, id);
      }
    }
    const foot = document.createElement("div");
    foot.className = "wn-footer";
    drawer.append(foot);
    rail = control(foot, "rail", "Collapse menu", () => {
      compact = !compact;
      pref("compact", compact ? "1" : "0");
      layout();
    });
    control(foot, "restore", "Previous menu", () => change(false));
    nav.onscroll = () => { if (tip) tip.hidden = true; };
    drawer.hidden = mobile.matches;
    layout();
  }

  function restore() {
    enabled = false;
    shell.classList.remove("wn-active", "wn-mini");
    for (const [button, {anchor, text, value, aria}] of originals) {
      if (text) text.data = value;
      if (aria == null) button.removeAttribute("aria-label");
      else button.setAttribute("aria-label", aria);
      if (button.id === "utilities-open") button.querySelector(".menu-icon")?.remove();
      if (menu.contains(button)) anchor.replaceWith(button);
      else anchor.remove();
    }
    originals.clear();
    sections.length = 0;
    drawer?.remove();
    trail?.remove();
    toggle?.remove();
    tip?.remove();
    drawer = toggle = tip = trail = null;
    menu.querySelector(".wn-restore")?.remove();
  }

  function change(useNew) {
    pref("previous", useNew ? "0" : "1");
    restore();
    if (useNew) mount();
    else control(menu, "restore", "New menu", () => change(true));
  }

  function sync() {
    const role = document.body.dataset.role;
    const eligible = document.body.classList.contains("cmms-authenticated") &&
      ["admin", "technician", "planner"].includes(role);
    let id = "";
    try { id = localStorage.getItem("cmmsTechnicianId") || ""; } catch {}
    const next = eligible ? "astir.navigation." + role + "." + id + "." : null;
    if (key === next) return;
    restore();
    folded.clear();
    key = next;
    if (!key) return;
    compact = pref("compact") === "1";
    change(pref("previous") !== "1");
  }

  // Utilities is dynamically added or removed by the existing session module.
  new MutationObserver(records => {
    if (!enabled) return;
    for (const [button, state] of originals) {
      if (!menu.contains(button)) {
        state.anchor.remove();
        originals.delete(button);
      }
    }
    move(menu.querySelector(":scope > #utilities-open"), assetList, "utilities");
    const active = menu.querySelector(".main-tab.active");
    if (records.some(r => r.target === active && r.attributeName === "class")) {
      for (const group of sections) if (group.list.contains(active)) folded.delete(group.title);
    }
    layout();
  }).observe(menu, {childList:true, subtree:true, attributes:true, attributeFilter:["class","style"]});
  new MutationObserver(sync).observe(document.body, {attributes:true, attributeFilter:["class","data-role"]});
  mobile.addEventListener("change", () => {
    if (enabled) { drawer.hidden = mobile.matches; layout(); }
  });
  menu.addEventListener("click", e => {
    if (enabled && mobile.matches && e.target.closest(".main-tab,#utilities-open")) {
      drawer.hidden = true;
      layout();
    }
  });
  menu.addEventListener("keydown", e => {
    if (enabled && mobile.matches && e.key === "Escape") {
      drawer.hidden = true;
      layout();
      toggle.focus();
    }
  });
  function hint(e) {
    if (!enabled || !compact || mobile.matches) return;
    const b = e.target.closest("button[aria-label]");
    if (!b) return;
    const rect = b.getBoundingClientRect();
    tip.textContent = b.getAttribute("aria-label");
    tip.style.left = rect.right + 14 + "px";
    tip.style.top = rect.top + "px";
    tip.hidden = false;
  }
  for (const event of ["pointerover","focusin"]) menu.addEventListener(event,hint);
  for (const event of ["pointerout","focusout","click"]) menu.addEventListener(event,() => { if (tip) tip.hidden = true; });
  sync();
})();
