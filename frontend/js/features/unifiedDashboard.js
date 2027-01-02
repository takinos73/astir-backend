// Leave the existing dashboard, brief and reports on their own data path.
(() => {
  const dateFmt=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Athens"});
  const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)?value:dateFmt.format(new Date(value));
  const epoch=value=>Date.parse(day(value)+"T00:00:00Z");
  const levels={all:"All",critical:"Critical",risk:"At Risk",watch:"Watch",stable:"Stable"};
  const join=(...values)=>values.filter(Boolean).join(" · ");

  function priorities(targets,today){
    const records=[],production=new Map(),history=new Map();
    // Keep Athens day conversions local to this snapshot, including PP comparisons.
    const dates=new Map();
    function timestamp(value){
      if(!dates.has(value))dates.set(value,epoch(value));
      return dates.get(value);
    }
    function add(source,name,id,group,place,sn){
      const rec={source,name,id,group,place,sn,jobs:[],metrics:createAssetDashboardRecord({machine_name:name})};
      records.push(rec);
      return rec;
    }
    // Executions carry the legacy asset key. Never guess between duplicate keys.
    function index(key,r){history.set(key,history.has(key)?null:r)}
    for(const a of state.assetsData){
      if(a.active===false)continue;
      const r=add("Production",a.model,"#"+a.id,a.line,"",a.serial_number);
      production.set(String(a.id),r);
      index(getAssetKey({...a,machine:a.model}),r);
    }
    const visits=new Map();
    for(const t of state.tasksData){
      if(t.status==="Done"||t.deleted_at)continue;
      const r=production.get(String(t.asset_id));
      if(!r)continue;
      const pp=t.preventive_package_visit_id;
      const key=pp&&r.id+"/"+pp;
      let job=key&&visits.get(key);
      if(!job){
        job={title:pp?t.preventive_package_title:t.task,ref:pp?"PP · Visit #"+pp:"Task #"+t.id,
          due:(pp&&t.preventive_package_cycle_due_date)||t.due_date,manual:!pp&&isPlannedManual(t),pending:0};
        if(key)visits.set(key,job);
        r.jobs.push(job);
      }
      job.pending++;
      job.safety ||= hasSafetyImpact(t);
      job.quality ||= hasQualityImpact(t);
      if(pp&&job.due&&t.due_date&&timestamp(job.due)!==timestamp(t.due_date))job.review=true;
    }
    const linked=new Map();
    for(const u of targets){
      const r=add("Utilities",u.name,u.code,u.system,u.location_name||"System PP",u.serial_number);
      r.target={system_code:u.system_code,code:u.code,kind:u.kind};
      r.jobs=(u.jobs||[]).map(j=>({...j,manual:j.kind==="Planned"}));
      r.metrics.breakdowns=Number(u.repairs||0);
      r.metrics.totalRepairMin=Number(u.minutes||0);
      if(u.latest)r.metrics.lastBreakdownDate=timestamp(u.latest);
      if(u.production_id&&!production.has(String(u.production_id))){
        const key=JSON.stringify([u.production_model,u.serial_number]);
        linked.set(key,linked.has(key)?null:r);
      }
    }
    for(const e of state.executionsData){
      if(!["restoration","unplanned"].includes(getExecutionType(e)))continue;
      const key=getAssetKey(e);
      const r=history.has(key)?history.get(key):linked.get(JSON.stringify([e.machine,e.serial_number]));
      if(!r)continue;
      r.metrics.breakdowns++;
      r.metrics.totalRepairMin+=Number(e.duration_min)||0;
      if(e.executed_at)r.metrics.lastBreakdownDate=Math.max(r.metrics.lastBreakdownDate||0,timestamp(e.executed_at));
    }
    for(const r of records){
      const a=r.metrics;
      for(const j of r.jobs){
        if(!j.due)continue;
        const age=(today-timestamp(j.due))/86400000;
        if(j.manual&&Math.abs(age)<=30)a.manualPlanned30d++;
        if(age < -DASHBOARD_DUE_SOON_DAYS)continue;
        if(age>0){
          a.overdue++;
          a.overdueDaysTotal+=age;
          a.maxOverdueDays=Math.max(age,a.maxOverdueDays);
        }else a.dueSoon++;
        const suffix=age>0?"Overdue":"DueSoon";
        if(j.safety)a["safety"+suffix]++;
        if(j.quality)a["quality"+suffix]++;
      }
      Object.assign(r,calculateAssetDashboardScore(a,today));
      r.jobs.sort((x,y)=>x.due&&y.due?dates.get(x.due)-dates.get(y.due):Number(!!y.due)-Number(!!x.due));
    }
    return records.sort((a,b)=>RISK_PRIORITY[a.riskLevel]-RISK_PRIORITY[b.riskLevel]||b.score-a.score||a.name.localeCompare(b.name,"el"));
  }

  function terms(r){
    const n=r.maxOverdueDays,m=r.manualPlanned30d;
    return [
      [`Overdue · ${r.overdue} × 6`,r.overdue*6],
      [`Due ≤ 7d · ${r.dueSoon} × 4`,r.dueSoon*4],
      [`Safety · ${r.safetyOverdue} × 50 + ${r.safetyDueSoon} × 25`,r.safetyOverdue*50+r.safetyDueSoon*25],
      [`Quality · ${r.qualityOverdue} × 30 + ${r.qualityDueSoon} × 15`,r.qualityOverdue*30+r.qualityDueSoon*15],
      [`Ημέρες · ⌊0,35 × ${r.overdueDaysTotal}⌋`,Math.floor(.35*r.overdueDaysTotal)],
      [`Μέγιστη καθυστέρηση · 2 × ${n}`,2*n],
      ["Κλιμάκωση · 7 / 14 / 30 ημέρες",(n>=7?10:0)+(n>=14?20:0)+(n>=30?40:0)],
      [`MTTR · ${r.avgMTTR??"—"} min (>60)`,r.avgMTTR>60?10:0],
      ["Αποκατάσταση ≤ 7 ημέρες",r.lastBreakdownDays!=null&&r.lastBreakdownDays<=7?8:0],
      [`Manual Planned ±30d · ${m}`,m>=10?12:m>=5?4:0]
    ];
  }
  function put(parent,tag,text,cls=""){
    const node=document.createElement(tag);
    node.className=cls;
    node.textContent=text;
    parent.append(node);
    return node;
  }
  function button(parent,text,action,cls){
    const b=put(parent,"button",text,cls);
    b.type="button";b.onclick=action;return b;
  }
  window.mountUnifiedDashboard=(active,load,{role="admin",openUtility}={})=>{
    const tab=document.getElementById("tab-dashboard");
    if(!tab?.querySelector(".dashboard-header"))return;
    let controller,records=[],stamp,source="All Plant",risk="all",page=0;
    const heading=put(tab.querySelector(".dashboard-header"),"div","","ud-heading");
    heading.parentNode.prepend(heading);
    put(heading,"div","Maintenance Dashboard","dashboard-title");
    const technician=role==="technician";
    put(heading,"div","Production & Utilities · "+(technician?"Technician":role==="planner"?"Planner":"Admin"),"dashboard-subtitle");
    const root=put(tab,"section","","ud"),d=put(tab,"dialog","","ud-detail");
    d.setAttribute("aria-label","Priority Score");
    const status=put(root,"p","");
    status.setAttribute("role","status");
    const tools=put(root,"div","","ud-tools"),scope=put(tools,"div","","ud-bar");
    const scopes=["All Plant","Production","Utilities"].map(s=>button(scope,s,()=>{source=s;risk="all";options();render()}));
    const group=put(scope,"select",""),place=put(scope,"select",""),q=put(scope,"input","");
    group.setAttribute("aria-label","System / Line");place.setAttribute("aria-label","Location");
    q.type="search";q.placeholder="Search name, ID, task…";q.setAttribute("aria-label",q.placeholder);
    group.onchange=()=>{locations();render()};place.onchange=q.oninput=()=>render();
    const flags=put(tools,"div","","ud-bar");
    function flag(text){
      const label=put(flags,"label",""),box=put(label,"input","");
      box.type="checkbox";label.append(text);box.onchange=()=>render();return box;
    }
    const late=flag("Overdue only"),recent=flag("Recent repair ≤ 7d"),compact=flag("Compact view");
    compact.checked=true;
    button(flags,"Reset",()=>{late.checked=recent.checked=false;q.value="";source="All Plant";risk="all";options();render()});
    button(flags,"↻ Utilities",refresh);
    const counts=put(root,"div","","ud-levels");
    const buttons=Object.entries(levels).map(([id,label])=>{
      const b=button(counts,label,()=>{risk=id;render()},id);
      return {id,b,total:put(b,"b","")};
    });
    const caption=put(root,"div","","ud-bar"),cards=put(root,"div","","ud-cards");
    const scoped=()=>records.filter(t=>source==="All Plant"||source===t.source);
    function fill(el,label,values){
      const prev=el.value;
      el.replaceChildren(new Option(label,""),...[...new Set(values.filter(Boolean))].sort().map(v=>new Option(v,v)));
      el.value=prev;if(el.selectedIndex<0)el.selectedIndex=0;
    }
    function locations(){
      fill(place,"All Locations",scoped().filter(t=>!group.value||group.value===t.group).map(t=>t.place));
      place.hidden=source!=="Utilities";
    }
    function options(){
      fill(group,"All Systems / Lines",scoped().map(t=>t.group));locations();
      scopes.forEach(b=>b.setAttribute("aria-pressed",b.textContent===source));
    }
    function openTarget(r){
      if(!active())return;
      if(!r.target){
        const serial=String(r.sn??"").trim();
        const matches=state.assetsData.filter(a=>String(a.serial_number??"").trim()===serial);
        if(!serial||matches.length!==1||"#"+matches[0].id!==r.id){
          status.textContent="Δεν υπάρχει μοναδικό Serial Number για "+r.name+" "+r.id;
          return;
        }
        return window.openAssetViewBySerial(serial,"overview");
      }
      if(!technician&&(role==="admin"||r.target.kind!=="SYSTEM"))return openUtility(r.target);
      // Restricted views reuse the scoped response without requesting the admin registry.
      d.replaceChildren();
      d.setAttribute("aria-label",r.name);
      put(d,"small",join("Utilities",r.group,r.target.system_code,r.target.kind));
      put(d,"h2",r.name);
      put(d,"p",join(r.id,r.place,r.sn&&"SN "+r.sn));
      put(d,"h3",r.target.kind==="SYSTEM"?"System PP":"Ενεργές εργασίες");
      jobs(r);
      button(d,"Close",()=>d.close());
      d.showModal();d.scrollTop=0;
    }
    function jobs(r){
      for(const j of r.jobs)put(d,"p",join(j.ref,j.title,j.due?day(j.due):"Χωρίς ημερομηνία",j.safety&&"Safety",j.quality&&"Quality",j.pending>1&&j.pending+" βήματα",j.review&&"Έλεγχος ημερομηνίας κύκλου"));
    }
    function explain(r){
      d.replaceChildren();
      d.setAttribute("aria-label","Priority Score");
      put(d,"small",join("ASTIR CMMS",stamp,r.source,r.id,r.group,r.sn));
      put(d,"h2",r.name);
      put(d,"strong",join("Score "+r.score,r.riskLabel));
      if(r.safetyOverdue)put(d,"p","Εκπρόθεσμη Safety → Critical ανεξάρτητα από το score.");
      const parts=terms(r);
      if(parts.reduce((s,t)=>s+t[1],0)===r.score){
        for(const [title,n] of parts)put(put(d,"div",title,"ud-bar"),"b","+"+n);
      }else put(d,"p","Η ανάλυση χρειάζεται επαλήθευση.");
      put(d,"small","Stable 0–14 · Watch 15–34 · At Risk 35–69 · Critical ≥70 ή Safety overdue");
      put(d,"p",join("Εκτελέσεις αποκατάστασης "+r.metrics.breakdowns,
        r.lastBreakdownDays!=null&&"Τελευταία πριν από "+r.lastBreakdownDays+" ημέρες"));
      put(d,"small","Τα PP μετρούν ανά επίσκεψη.");
      const foot=put(d,"div","","ud-bar");
      button(foot,"Print / PDF",()=>window.print());button(foot,"Close",()=>d.close());
      d.showModal();d.scrollTop=0;
    }
    function indicators(card,r){
      const info=put(card,"div","","ud-indicators");
      function line(icon,label,value,cls){
        const row=put(info,"div","",cls);
        put(row,"span",icon).setAttribute("aria-hidden","true");
        row.append(label+": ");
        put(row,"b",value);
      }
      for(const [key,icon,label] of [["safety","🛡","Safety"],["quality","◆","Quality"]]){
        const overdue=r[key+"Overdue"],soon=r[key+"DueSoon"];
        if(overdue||soon)line(icon,label,join(overdue&&overdue+" overdue",soon&&soon+" due soon"),"ud-"+key);
      }
      line("🧩","Manual load (30d)",r.manualPlanned30d);
      const days=r.lastBreakdownDays;
      line("⚡","Last breakdown",days==null?"—":days===0?"Today":days===1?"1 day ago":days+" days ago");
    }
    // New snapshots create new records. Only build search text on demand.
    const searchText=new WeakMap();
    function matches(r,query){
      if(!searchText.has(r)){
        const fields=[r.name,r.id,r.sn,r.group,r.place];
        for(const job of r.jobs)fields.push(job.title,job.ref);
        searchText.set(r,fields.join(" ").toLowerCase());
      }
      return searchText.get(r).includes(query);
    }
    function render(p=0){
      const query=q.value.trim().toLowerCase();
      const all=scoped().filter(r=>(!group.value||group.value===r.group)&&(place.hidden||!place.value||r.place===place.value)&&
        (!late.checked||r.overdue)&&(!recent.checked||r.lastBreakdownDays!=null&&r.lastBreakdownDays<=7)&&
        (!query||matches(r,query)));
      const counts={all:all.length,critical:0,risk:0,watch:0,stable:0};
      for(const r of all)counts[r.riskLevel]++;
      for(const {id,b,total} of buttons){
        b.setAttribute("aria-pressed",risk===id);
        total.textContent=counts[id];
      }
      const list=risk==="all"?all:all.filter(r=>risk===r.riskLevel);
      page=Math.max(0,Math.min(p,Math.ceil(list.length/12)-1));
      const start=page*12;
      caption.replaceChildren();cards.replaceChildren();
      put(caption,"b","Maintenance Priorities");
      put(caption,"span",list.length?`${start+1}–${Math.min(start+12,list.length)} / ${list.length}`:"0 αποτελέσματα");
      if(list.length>12){
        button(caption,"‹ Previous",()=>render(page-1)).disabled=!page;
        button(caption,"Next ›",()=>render(page+1)).disabled=start+12>=list.length;
      }
      for(const r of list.slice(start,start+12)){
        const card=put(cards,"article","",r.riskLevel),top=put(card,"div","","ud-bar");
        put(top,"span",r.source,r.source);put(top,"b",r.riskLabel,"ud-risk");
        button(put(card,"h3",""),r.name,()=>openTarget(r),"ud-target");
        put(card,"small",join(r.group,r.target&&r.id,r.sn));
        put(card,"div",r.jobs[0]?.title||"—");
        const stats=put(card,"div","","ud-stats");
        for(const [label,n] of [["Overdue",r.overdue],["Due ≤ 7d",r.dueSoon],["⏱ MTTR",r.avgMTTR==null?"—":r.avgMTTR+" min"]])
          put(put(stats,"div",label),"b",n);
        indicators(card,r);
        if(!compact.checked)put(card,"small",join(r.place,r.jobs[0]?.ref));
        const foot=put(card,"div","","ud-bar");
        put(foot,"strong","Score "+r.score);
        button(foot,"ⓘ Why this score?",()=>explain(r),"ud-why").setAttribute("aria-label","Why this score? "+r.name);
      }
    }
    async function refresh(){
      controller?.abort();
      controller=new AbortController();
      const {signal}=controller;
      status.textContent="Ενημέρωση…";
      let targets=[],partial=false;
      try{
        const data=await load(AbortSignal.any([signal,AbortSignal.timeout(12000)]));
        if(!Array.isArray(data.targets))throw Error();
        targets=data.targets;
      }catch{partial=true}
      if(signal.aborted)return;
      if(!active())return dispose();
      try{
        stamp=day(new Date());
        records=priorities(targets,epoch(stamp));
        const review=records.filter(r=>r.jobs.some(j=>j.review)).length;
        status.textContent=join(stamp,partial&&"Μόνο Production · Αδυναμία φόρτωσης Utilities",
          review&&"Έλεγχος ημερομηνίας κύκλου PP σε "+review+" εγγραφές");
        options();render(page);
      }catch{
        records=[];options();render();status.textContent="Αδυναμία υπολογισμού. Δοκίμασε ανανέωση.";
      }
    }
    function dispose(){
      if(!root.isConnected)return;
      controller?.abort();tab.classList.remove("ud-enabled");
      delete window.refreshUnifiedDashboard;
      d.close();d.remove();heading.remove();root.remove();
    }
    tab.classList.add("ud-enabled");
    window.refreshUnifiedDashboard=()=>{refresh();return true};
    refresh();
    return {dispose};
  };
})();
