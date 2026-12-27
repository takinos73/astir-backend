// Opt-in Admin view. Leave the existing Tasks DOM, filters and Production data intact.
window.mountUnifiedTasks=function({active,request,load}){
 const tab=document.getElementById("tab-tasks");
 if(!tab||!active()||document.getElementById("unified-tasks"))return;
 const put=(p,tag,text="",cls="")=>{
   const n=document.createElement(tag);n.textContent=text;n.className=cls;p.append(n);return n;
 };
 const button=(p,title,click,cls="")=>{
   const b=put(p,"button",title,cls);b.type="button";b.onclick=click;return b;
 };
 const toggle=button(tab,"Unified Tasks",()=>switchMode(!enabled),"ux-switch");
 tab.prepend(toggle);
 const root=put(tab,"div","","ux");root.id="unified-tasks";root.hidden=true;
 const $=key=>root.querySelector("#ux-"+key);
 root.innerHTML=`
 <div class="ux-bar"><div><h2>Maintenance Tasks</h2><small>Production & Utilities · Admin</small></div>
 <div class="ux-flex" id="ux-top"><button id="ux-refresh">↻ Ανανέωση</button><button id="ux-brief">☀ Daily Brief</button>
 <button id="ux-add" class="ux-primary">＋ New Task</button></div></div>
 <div id="ux-status" role="status"></div>
 <div class="ux-stats" id="ux-stats"></div>
 <div class="ux-panel ux-tools">
 <div class="ux-bar"><div id="ux-sources" class="ux-group"></div><div class="ux-flex">
 <button id="ux-history">◷ History</button><button id="ux-analytics">▥ KPI / Analytics</button></div></div>
 <div class="ux-bar"><div class="ux-tags" id="ux-types"></div><div class="ux-group" id="ux-quick"></div></div>
 <div class="ux-flex ux-line">
 <select id="ux-group" aria-label="System / Line"></select>
 <select aria-label="Machine or Equipment" id="ux-target"></select>
 <select id="ux-assignee" aria-label="Technician"></select>
 </div><div class="ux-flex ux-line">
 <input id="ux-search" type="search" aria-label="Search tasks" placeholder="Search task, machine, serial or ID…">
 <input aria-label="Task period" id="ux-period" placeholder="Select period" readonly>
 <button id="ux-clear" aria-label="Clear task period" hidden>×</button>
 <button id="ux-reset">Reset</button><button id="ux-print">Print Tasks</button></div></div>
 <div id="ux-selection" class="ux-bar" hidden><strong id="ux-selected"></strong>
 <div class="ux-flex"><button id="ux-unselect">Clear</button><button class="ux-primary" id="ux-bulk">Bulk Done</button></div></div>
 <div id="ux-results"></div>
 <dialog id="ux-past"><div class="ux-cap"><b>Executed Tasks</b><button id="ux-close" aria-label="Close History">×</button></div>
 <div class="ux-pad">
 <div class="ux-tools ux-panel"><div class="ux-bar"><div class="ux-group" id="ux-hSources"></div><button id="ux-hPrint">Print</button></div>
 <div class="ux-flex"><select id="ux-days" aria-label="History period"><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All dates</option></select>
 <select id="ux-hType" aria-label="History type"></select><input id="ux-hSearch" type="search" aria-label="Search history" placeholder="Free Text Search">
 <select id="ux-tech" aria-label="All technicians"></select>
 <input id="ux-hPeriod" placeholder="Select period" aria-label="Execution period" readonly><button id="ux-hClear" aria-label="Clear execution period" hidden>×</button>
 <button id="ux-hReset">Reset</button></div></div>
 <div id="ux-hStatus" role="status"></div><div id="ux-hResults"></div><div class="ux-flex" id="ux-summary"></div></div></dialog>
 <dialog id="ux-info"><div class="ux-cap"><b id="ux-infoTitle"></b><button id="ux-dismiss" aria-label="Close">×</button></div><div class="ux-pad" id="ux-content"></div></dialog>`;
 const past=$("past"),info=$("info");
 const types=["Breakdown","Planned","Preventive","PP"],sources=["All","Production","Utilities"];
 const tone=k=>k==="Breakdown"?"red":k==="Planned"?"amber":"blue";
 const paint=(el,k)=>el.style.setProperty("--ux-tone","var(--ux-"+tone(k)+")");
 const day=n=>{const d=new Date();d.setDate(d.getDate()+n);return date(d)};
 const date=value=>{
   if(!value)return "";
   if(typeof value==="string"&&/^\d{4}-\d\d-\d\d$/.test(value))return value;
   const d=new Date(value);
   return Number.isNaN(+d)?"":d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
 };
 const fmt=s=>s?s.split("-").reverse().join("/"):"—";
 const norm=s=>String(s??"").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replaceAll("ς","σ").trim();
 const join=(...args)=>args.filter(Boolean).join(" · ");
 const num=(n,len=4)=>String(n).padStart(len,"0");
 function utility(j,h){
   const kind={PM:"Preventive",BD:"Breakdown"}[j.kind]||j.kind;
   const ref="U-"+(j.kind==="Planned"?"WO":j.kind)+"-"+num(j.number,["PP","PM"].includes(j.kind)?3:4);
   return {source:"Utilities",group:j.system,groupKey:"U:"+j.system_code,key:"U:"+j.code,asset:j.name,loc:join(j.location_name,j.serial_number),unit:join(j.system,j.area_name,j.cycle&&"Κύκλος "+j.cycle),
     ref,kind,title:j.title,people:(j.people||[]).filter(Boolean),minutes:j.minutes,date:date(h?j.finished:j.due),
     status:h?"Done":j.kind==="BD"?"Άμεσα":j.kind==="PP"?j.completed+" / "+j.total:"Scheduled",
     search:join(j.code,j.system_code),job:j};
 }
 function production(rows,h){
   const out=[],packs=new Map();
   for(const t of rows){
     const pack=t.preventive_package_visit_id&&!t.breakdown_id&&!t.scheduled_maintenance_id;
     const kind=pack?"PP":t.breakdown_id||t.is_planned===false?"Breakdown":
       t.scheduled_maintenance_id?"Planned":isPreventive(t)?"Preventive":"Planned";
     const ref=pack?"PP"+num(t.preventive_package_id):t.breakdown_id?"BD-"+num(t.breakdown_id,5):
       t.scheduled_maintenance_id?"SM-"+num(t.scheduled_maintenance_id,5):"Task #"+(t.task_id||t.id);
     const asset=t.machine_name||t.machine||t.asset_name||"—";
     const item={source:"Production",group:t.line_code||t.line,groupKey:"P:"+(t.line_code||t.line),key:"P:"+(t.asset_id||join(asset,t.serial_number)),asset,
       loc:join(t.line_code||t.line,t.serial_number),unit:join(t.section,t.unit),ref,kind,
       title:pack&&!h?t.preventive_package_title||ref:t.task||ref,
       date:date(h?t.executed_at:(t.preventive_package_cycle_due_date||t.due_date)),
       minutes:Number(t.duration_min)||0,people:[h?t.executed_by:t.technician_name].filter(Boolean),
       status:h?"Done":t.packReadyToClose?"Ready to close":t.asset_idle_since?"Idle":t.status,
       search:join(t.task,t.task_id||t.id,t.notes,t.preventive_package_title,t.breakdown_title),record:t};
     if(pack&&!h){
       const prior=packs.get(t.preventive_package_visit_id);
       if(prior){prior.minutes+=item.minutes;prior.search+=" "+item.search;continue}
       packs.set(t.preventive_package_visit_id,item);
       if(!t.packReadyToClose)item.status=(t.preventive_package_done_count||0)+" / "+t.preventive_package_task_count;
     }
     out.push(item);
   }
   return out;
 }
 let enabled=false,disposed=false,utilityDialog=null,productionRows=[],utilityRows=[],historyRows=[],completed=null;
 let source="All",type="",quick="All",hSource="All",range=null,hRange=null;
 let current=[],executed=[],page=0,hPage=0,controller,hController;
 const valid=()=>!disposed&&enabled&&active();
 function choices(id,labels,value,fn){
   const host=$(id);host.replaceChildren();
   for(const label of labels){
     const b=button(host,label,()=>fn(label));
     b.setAttribute("aria-pressed",String(label===value));
     if(types.includes(label))paint(b,label);
   }
 }
 function select(id,options,placeholder){
   const el=$(id),value=el.value;
   el.replaceChildren(new Option(placeholder,""));
   for(const [key,name] of options)el.add(new Option(name,key));
   if(options.has(value))el.value=value;
   el.title=el.selectedOptions[0].textContent;
 }
 const matches=(t,q)=>!q||norm(join(t.title,t.asset,t.loc,t.unit,t.ref,t.search,...t.people)).includes(q);
 const within=(t,r)=>!r||t.date>=r[0]&&t.date<=r[1];
 const bySource=(t,s)=>s==="All"||s===t.source;
 const late=t=>!!t.date&&t.date<day(0);
 function refreshProduction(){
   if(!valid())return;
   productionRows=production([...(state.tasksData||[]),...(typeof preventivePacksReadyToClose==='undefined'?[]:preventivePacksReadyToClose)],false);
   render();
 }
 function render(){
   if(!valid())return;
   const pool=productionRows.concat(utilityRows).filter(t=>bySource(t,source));
   const groups=new Map(pool.filter(t=>t.group).map(t=>[t.groupKey,join(t.group,t.source)]));
   const sorted=m=>new Map([...m].sort((a,b)=>a[1].localeCompare(b[1],"el",{numeric:true})));
   select("group",sorted(groups),"All Systems / Lines");
   const scoped=pool.filter(t=>!$("group").value||t.groupKey===$("group").value);
   select("target",sorted(new Map(scoped.map(t=>[t.key,join(t.asset,t.loc,t.source)]))),"All Machines / Equipment");
   const targets=scoped.filter(t=>!$("target").value||t.key===$("target").value);
   const names=targets.flatMap(t=>t.people.map(n=>["name:"+n,n]));
   const options=sorted(new Map(names));
   if(targets.some(t=>!t.people.length))options.set("unknown","Χωρίς στοιχεία ανάθεσης");
   select("assignee",options,"All technicians");
   const person=$("assignee").value,q=norm($("search").value);
   const today=day(0),limit=day(7);
   const overdue=t=>!!t.date&&t.date<today;
   const soon=t=>t.date>=today&&t.date<=limit;
   current=targets.filter(t=>(!type||t.kind===type)&&matches(t,q)&&within(t,range)&&
     (!person||(person==="unknown"?!t.people.length:t.people.some(n=>"name:"+n===person)))&&
     (quick==="This Week"?soon(t):quick==="Today"?t.date===today:quick==="Overdue"?overdue(t):true))
     .sort((a,b)=>Number(b.kind==="Breakdown")-Number(a.kind==="Breakdown")||(a.date||"9999").localeCompare(b.date||"9999"));
   const doneP=Number(document.getElementById("kpiDone")?.textContent);
   const count=source!=="Production"&&completed===null?null:(source==="Utilities"?0:doneP)+(source==="Production"?0:completed);
   const numbers=[current.length,current.filter(overdue).length,current.filter(soon).length,count];
   const stats=$("stats");stats.replaceChildren();
   ["Filtered tasks","Overdue","Due ≤ 7 days","Completed · "+source].forEach((label,i)=>{
     const b=button(stats,label,()=>{
       if(i===3)return openHistory(true);
       clearDates(false);quick=["All","Overdue","This Week"][i];page=0;render();
     });
     put(b,"b",numbers[i]??"—");
   });
   choices("sources",sources,source,v=>{source=v;$("group").value=$("target").value=$("assignee").value="";page=0;render()});
   choices("types",types,type,v=>{type=v===type?"":v;page=0;render()});
   choices("quick",["All","Today","This Week","Overdue"],quick,v=>{clearDates(false);quick=v;page=0;render()});
   list(false);
 }
 function historyRender(){
   if(!valid())return;
   choices("hSources",sources,hSource,v=>{hSource=v;hPage=0;historyRender()});
   const days=$("days").value,q=norm($("hSearch").value);
   const pool=historyRows.filter(t=>bySource(t,hSource));
   const names=[...new Set(pool.flatMap(t=>t.people))].sort();
   select("tech",new Map(names.map(n=>[n,n])),"All technicians");
   executed=pool.filter(t=>(!$("tech").value||t.people.includes($("tech").value))&&
     (!$("hType").value||t.kind===$("hType").value)&&matches(t,q)&&within(t,hRange)&&
     (days==="all"||t.date>=day(1-Number(days)))).sort((a,b)=>b.date.localeCompare(a.date));
   list(true);
   $("summary").replaceChildren();
   for(const kind of types){
     const subset=executed.filter(t=>t.kind===kind);
     paint(put($("summary"),"b",kind+" · "+subset.length+" / "+subset.reduce((n,t)=>n+(t.minutes||0),0)+" min","ux-badge"),kind);
   }
 }
 // Keep selection local to the visible page. Never reuse Asset View's selected IDs.
 const selected=new Set();
 let saving=false,needsReload=false;
 function eligible(t){
   const r=t.record;
   return t.source==="Production"&&r?.asset_id&&r.id&&r.status==="Planned"&&r.is_planned===true&&
     !r.asset_idle_since&&!r.breakdown_id&&!r.scheduled_maintenance_id&&!r.preventive_package_visit_id&&
     !r.preventive_package_id&&!r.packReadyToClose;
 }
 function syncSelection(){
   const first=selected.values().next().value;
   $("selection").hidden=!first;
   $("selected").textContent=first?join(first.asset,first.loc,selected.size+" selected"):"";
   $("bulk").disabled=saving||needsReload||selected.size<2;
   for(const cb of $("results").querySelectorAll(".ux-check")){
     cb.checked=selected.has(cb.task);
     cb.disabled=saving||needsReload||!!first&&first.key!==cb.task.key;
   }
 }
 $("unselect").onclick=()=>{selected.clear();syncSelection()};
 $("bulk").onclick=()=>{
   if(!valid()||saving||needsReload||selected.size<2)return;
   const tasks=[...selected], snapshot=state.tasksData;
   const box=showInfo("Bulk Done · Production");
   put(box,"h3",join(tasks[0].asset,tasks[0].loc));
   put(box,"p","Η κάθε εργασία θα καταγραφεί με την εκτιμώμενη διάρκειά της.");
   const ul=put(box,"ul");
   for(const t of tasks)put(ul,"li",join(t.ref,t.title,t.minutes+" min"));
   const form=put(box,"form","","ux-tools");
   const tech=put(form,"select");tech.required=true;tech.id="ux-performer";
   tech.setAttribute("aria-label","Technician");
   tech.add(new Option("Επιλέξτε τεχνικό",""));
   const roster=(state.techniciansData||[]).filter(t=>t.active!==false&&t.id&&t.name);
   for(const t of roster)tech.add(new Option(t.name,t.id));
   const label=put(form,"label","Ημερομηνία και ώρα ολοκλήρωσης");
   const when=put(form,"input");when.type="datetime-local";when.id="ux-when";label.htmlFor=when.id;
   const now=new Date();
   when.value=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,16);
   when.required=true;
   const note=put(form,"input");note.placeholder="Κοινή σημείωση (προαιρετικά)";
   const message=put(form,"strong",roster.length?"":"Δεν υπάρχουν διαθέσιμοι τεχνικοί.");
   message.setAttribute("role","status");
   const submit=put(form,"button","Επιβεβαίωση · "+tasks.length+" εργασίες","ux-primary");
   submit.disabled=!roster.length;
   form.onsubmit=async e=>{
     e.preventDefault();
     if(!valid()||saving||needsReload)return;
     const person=roster.find(t=>String(t.id)===tech.value),at=new Date(when.value);
     if(!person||!Number.isFinite(+at)||+at>Date.now()){
       message.textContent="Έλεγξε τον τεχνικό και την ώρα ολοκλήρωσης.";return;
     }
     if(snapshot!==state.tasksData||tasks.some(t=>!eligible(t)||t.key!==tasks[0].key||!selected.has(t)||!snapshot.includes(t.record))){
       message.textContent="Οι εργασίες άλλαξαν. Κλείσε το παράθυρο και επίλεξέ τες ξανά.";return;
     }
     const notes=note.value.trim()||null;
     if(notes&&!confirm("Η κοινή σημείωση θα εφαρμοστεί σε όλες τις επιλεγμένες εργασίες. Συνέχεια;"))return;
     saving=true;form.inert=true;submit.disabled=true;$("dismiss").disabled=true;
     info.oncancel=ev=>ev.preventDefault();
     let success=false;
     try{
       const res=await fetch(API+"/tasks/bulk-done",{method:"POST",headers:{"Content-Type":"application/json"},
         signal:AbortSignal.timeout(30000),body:JSON.stringify({taskIds:tasks.map(t=>t.record.id),
         technician_id:Number(person.id),completed_by:person.name,completed_at:at.toISOString(),notes})});
       success=res.ok&&(await res.json()).success===true;
     }catch{ /* A timeout may follow a commit. Never retry automatically. */ }
     finally{
       saving=false;info.oncancel=null;$("dismiss").disabled=false;form.inert=false;
     }
     if(!valid())return;
     needsReload=true;selected.clear();syncSelection();
     box.replaceChildren();
     put(box,"p",success?"Ολοκληρώθηκαν "+tasks.length+" εργασίες.":"Δεν επιβεβαιώθηκε η ολοκλήρωση. Έλεγξε το History πριν από νέα προσπάθεια.");
     try{
       await loadTasks({valid});
       if(valid()){needsReload=false;refreshProduction()}
     }catch{put(box,"p","Η λίστα δεν ανανεώθηκε. Πάτησε Ανανέωση.")}
   };
 };
 function list(h){
   const rows=h?executed:current,host=$(h?"hResults":"results");
   const last=Math.max(0,Math.ceil(rows.length/20)-1);
   const p=h?(hPage=Math.min(hPage,last)):(page=Math.min(page,last));
   if(!h){
     const visible=rows.slice(p*20,p*20+20);
     for(const t of selected)if(!visible.includes(t))selected.delete(t);
   }
   host.replaceChildren();
   const bar=put(host,"div","","ux-bar ux-caption");
   put(bar,"b",h?"Executions":"Active Tasks");
   put(bar,"small",rows.length+(h?" executions":" tasks")+" · "+(h?hSource:source));
   const cards=put(host,"div","","ux-panel");
   const head=put(cards,"div","","ux-row ux-head");
   for(const s of ["Machine / Area","Task · Section / Unit","Type",h?"Executed":"Due date",h?"Executed by":"Technician","Actions"])put(head,"span",s);
   if(!rows.length)put(cards,"div","Δεν υπάρχουν εγγραφές για την επιλογή σου.","ux-pad");
   for(const t of rows.slice(p*20,p*20+20)){
     const row=put(cards,"div","","ux-row");paint(row,t.kind);
     function cell(key,main,sub){
       const el=put(row,"div","","ux-"+key);
       put(el,"b",main);if(sub)put(el,"small",sub);
       return el;
     }
     const asset=cell("asset",t.asset,t.loc);
     asset.dataset.source=t.source;
     asset.prepend(put(asset,"small",t.source==="Utilities"?"⚡ Utilities":"▥ Production","ux-source"));
     cell("task",t.title,join(t.unit,t.minutes!=null?t.minutes+" min":""));
     cell("kind",t.kind,t.ref).firstChild.className="ux-badge";
     const due=cell("due",fmt(t.date),t.status);
     if(!h&&(late(t)||t.kind==="Breakdown"))due.classList.add("ux-late");
     cell("person",t.people.join(", ")||"—");
     const actions=put(row,"div","","ux-actions");
     if(!h&&eligible(t)){
       const cb=put(actions,"input","","ux-check");cb.type="checkbox";cb.task=t;
       cb.setAttribute("aria-label","Bulk Done · "+t.ref);cb.title="Bulk Done · Production · ίδιο μηχάνημα";
       cb.onchange=()=>{if(cb.checked)selected.add(t);else selected.delete(t);syncSelection()};
     }
     button(actions,"View",()=>view(t,h));
     if(h&&t.record){
       if(!t.record.breakdown_id&&!t.record.scheduled_maintenance_id&&["Planned","Preventive"].includes(t.kind)){
         button(actions,"↶",async()=>{
           if(valid()&&await undoExecution(t.record.id)&&valid())readHistory();
         }).title="Undo";
       }
       button(actions,"⎙",()=>printExecution(t.record.id)).title="Print";
     }
   }
   if(!h)syncSelection();
   if(last){
     const foot=put(host,"div","","ux-bar ux-caption");
     function go(n){if(h)hPage=n;else page=n;list(h);host.scrollIntoView({block:"start"})}
     button(foot,"‹ Previous",()=>go(p-1)).disabled=!p;
     put(foot,"b",(p+1)+" / "+(last+1));
     button(foot,"Next ›",()=>go(p+1)).disabled=p===last;
   }
 }
 function view(t,h){
   if(!valid())return;
   if(t.job)return openUtility(t,h);
   const r=t.record;
   if(h)past.close();
   if(t.kind==="PP")return openPreventivePackDetail(r.preventive_package_visit_id,t.ref);
   if(h){
     if(r.breakdown_id)return openBreakdownDetail(Number(r.breakdown_id));
     if(r.scheduled_maintenance_id)return openScheduledMaintenanceDetail(Number(r.scheduled_maintenance_id));
     return viewHistoryEntry(r.id,r);
   }
   viewTask(r.id);
 }
 function openUtility(t,h){
   const job=t.job;
   if(document.getElementById("utility-panel"))return;
   const d=utilityDialog=put(document.body,"dialog");
   d.id="utility-panel";d.className="ux-detail";
   const header=put(d,"header"),heading=put(header,"div");
   put(heading,"span",join(job.system,job.location_name,job.code));
   put(heading,"h2",join(job.name,t.ref));button(header,"×",()=>d.close());
   const body=put(d,"div","","up-content ut-orders");
   d.showModal();
   let module,first=true,changed=false;
   const ctx={d,body,put,button,item:{...job,kind:job.target_kind},row:{code:job.system_code,name:job.system},
     initial:{kind:h?"history":job.kind,page:job.page,closed:job.closed},
     select:history=>module.show(history),
     async request(...args){
       const data=await request(...args);
       if(args[2]){
         changed=true;
         if(!d.open&&valid())refreshAfterWrite();
       }else if(first&&d.open){
         first=false;
         const rows=data.rows||data.jobs;
         const index=rows.findIndex(x=>x.id===job.id&&(job.cycle==null||x.cycle===job.cycle));
         if(index<0||data.revision!==job.revision||
           (job.kind==="BD"&&(!rows[index].tasks[job.task_index]||rows[index].tasks[job.task_index].deleted||
           Boolean(rows[index].tasks[job.task_index].done)!==h))){
           body.textContent="Η λίστα άλλαξε. Κλείσε την καρτέλα και πάτησε Ανανέωση.";
           module.stop();return data;
         }
         requestAnimationFrame(()=>{
           if(!d.open)return;
           const node=body.querySelectorAll(".wo-job,.pm-card,.ub-card")[index];
           if(!node)return;
           const part=job.kind==="BD"?node.querySelector('[data-task-index="'+job.task_index+'"]'):
             job.task_index!=null?node.querySelectorAll(".pm-line")[job.task_index]:null;
           const focus=part||node;
           focus.classList.add("ux-focus");
           focus.scrollIntoView({block:"nearest"});
         });
       }
       return data;
     }};
   d.onclose=()=>{module?.stop();d.remove();utilityDialog=null;if(changed&&valid())refreshAfterWrite()};
   if(job.kind==="Planned"){module=window.utilityPlanned(ctx);module.show(h,job.page)}
   else{module=(job.kind==="BD"?window.utilityBreakdowns:window.utilityPreventive)(ctx);module.show()}
 }
 function refreshAfterWrite(){refresh();if(past.open)readHistory()}
 async function refresh(){
   if(!valid())return;
   controller?.abort();
   const next=controller=new AbortController();
   $("status").textContent="Ανανέωση Utilities…";
   try{
     const result=await load(AbortSignal.any([next.signal,AbortSignal.timeout(15000)]),false);
     if(!valid()||next!==controller)return;
     utilityRows=result.rows.map(j=>utility(j,false));completed=result.completed;
     $("status").textContent="";
   }catch(e){
     if(!valid()||next!==controller)return;
     utilityRows=[];completed=null;
     $("status").textContent="Τα Utilities δεν φορτώθηκαν. Η λίστα είναι ελλιπής. Δοκίμασε Ανανέωση ή επέστρεψε στην αρχική οθόνη.";
   }
   refreshProduction();
 }
 async function readHistory(){
   if(!valid())return;
   hController?.abort();
   const next=hController=new AbortController();
   $("hStatus").textContent="Φόρτωση ιστορικού…";
   const signal=AbortSignal.any([next.signal,AbortSignal.timeout(20000)]);
   const [prod,util]=await Promise.allSettled([
     fetch(API+"/executions",{signal,cache:"no-store"}).then(async r=>{
       if(!r.ok)throw Error();
       const data=await r.json();
       return production(data,true);
     }),load(signal,true).then(r=>r.rows.map(j=>utility(j,true)))
   ]);
   if(!valid()||!past.open||next!==hController)return;
   historyRows=[...(prod.value||[]),...(util.value||[])];
   $("hStatus").textContent=[prod.status==="rejected"?"Δεν φορτώθηκε το Production.":"",util.status==="rejected"?"Δεν φορτώθηκαν τα Utilities.":""].join(" ").trim();
   historyRender();
 }
 function openHistory(all){
   if(!valid())return;
   historyRows=[];past.showModal();resetHistory(all);readHistory();
 }
 function picker(hist){
   const input=$(hist?"hPeriod":"period");
   if(typeof flatpickr!=="function"){input.placeholder="Ημερολόγιο μη διαθέσιμο";input.disabled=true;return}
   return flatpickr(input,{mode:"range",dateFormat:"d-m-Y",disableMobile:true,
     static:hist,
     onChange(dates){
       if(dates.length!==2)return;
       const pair=dates.map(date);
       $(hist?"hClear":"clear").hidden=false;
       if(hist){hRange=pair;$("days").value="all";hPage=0;historyRender()}
       else{range=pair;quick="Range";page=0;render()}
     }});
 }
 const pick=picker(false),hPick=picker(true);
 function clearDates(h){
   (h?hPick:pick)?.clear(false);
   $(h?"hClear":"clear").hidden=true;
   if(h)hRange=null;else range=null;
 }
 function reset(all=true){
   if(all)source="All";
   $("search").value=$("group").value=$("target").value=$("assignee").value=type="";page=0;quick="All";clearDates(false);render();
 }
 function resetHistory(all=false){
   hSource=source;hPage=0;clearDates(true);
   $("hSearch").value=$("tech").value=$("hType").value="";$("days").value=all?"all":"7";historyRender();
 }
 function report(h){
   const rows=h?executed:current;
   if(!rows.length)return;
   const w=window.open("","_blank");
   if(!w)return;
   w.opener=null;
   w.document.title="astir-cmms_"+(h?"ExecutedTasks":"Tasks")+"Report";
   const target=w.document.body;
   target.style.cssText="font:13px/1.5 Segoe UI,sans-serif;color:#142d46;overflow-wrap:anywhere";
   put(target,"h2","ASTIR CMMS · "+(h?"Executed Tasks":"Maintenance Tasks")+" · "+(h?hSource:source));
   put(target,"p",fmt(day(0))+" · "+rows.length+" εγγραφές");
   put(target,"b",$(h?"hStatus":"status").textContent);
   for(const t of rows){
     const line=put(target,"div");line.style.cssText="padding:10px 0;border-bottom:1px solid #ccc;break-inside:avoid";
     put(line,"b",join(t.source,t.ref,t.asset,t.loc,t.title));
     put(line,"div",join(t.kind,t.unit,fmt(t.date),t.status,t.minutes!=null?t.minutes+" min":"",...t.people));
   }
   w.onafterprint=()=>w.close();w.print();
 }
 function showInfo(title){
   $("infoTitle").textContent=title;
   const box=$("content");box.replaceChildren();info.showModal();return box;
 }
 function native(box,label,id){
   const el=document.getElementById(id);
   if(el&&!el.disabled)button(box,label,()=>{info.close();if(valid())el.click()});
 }
 function summary(brief){
   const box=showInfo((brief?"Daily Brief":"KPI / Analytics")+" · "+source);
   put(box,"p","Τρέχοντα φίλτρα · "+current.length+" εγγραφές · "+fmt(day(0)));
   put(box,"strong",$("status").textContent);
   if(brief){
     const urgent=current.filter(t=>t.kind==="Breakdown"||t.date&&t.date<=day(0));
     put(box,"h3","Βλάβες, σημερινές και εκπρόθεσμες · "+urgent.length);
     for(const t of urgent)button(box,join(t.ref,t.asset,t.title,fmt(t.date)),()=>{info.close();view(t,false)},"ux-link");
   }else{
     for(const s of sources.slice(1).filter(s=>source==="All"||source===s)){
       put(box,"h3",s);
       for(const kind of types){
         const group=current.filter(t=>t.source===s&&t.kind===kind);
         put(box,"p",kind+" · "+group.length+" εργασίες · "+group.filter(late).length+" εκπρόθεσμες");
       }
     }
   }
   if(source!=="Utilities")native(box,brief?"Production Daily Brief":"Production Analytics",brief?"openDailyBriefBtn":"openAnalyticsBtn");
 }
 $("brief").onclick=()=>summary(true);
 $("analytics").onclick=()=>summary(false);
 $("add").onclick=()=>{
   const box=showInfo("New Task");
   put(box,"p","Production · Δημιουργία εργασίας σε μηχάνημα");
   native(box,"＋ Production","addTaskBtn");
   put(box,"p","Utilities · Επίλεξε System → Equipment ή Maintenance Area → View → Planned Tasks.");
   native(box,"Άνοιγμα Utilities →","utilities-open");
 };
 $("history").onclick=()=>openHistory(false);
 $("close").onclick=()=>past.close();
 $("dismiss").onclick=()=>info.close();
 past.onclose=()=>{hController?.abort();hPick?.close()};
 $("print").onclick=()=>report(false);
 $("hPrint").onclick=()=>report(true);
 $("reset").onclick=()=>reset();
 $("hReset").onclick=()=>resetHistory();
 $("clear").onclick=()=>{clearDates(false);quick="All";page=0;render()};
 $("hClear").onclick=()=>{clearDates(true);hPage=0;historyRender()};
 $("group").onchange=()=>{$("target").value=$("assignee").value="";page=0;render()};
 $("target").onchange=$("assignee").onchange=$("search").oninput=()=>{page=0;render()};
 select("hType",new Map(types.map(k=>[k,k])),"All types");
 $("hType").onchange=$("hSearch").oninput=$("tech").onchange=()=>{hPage=0;historyRender()};
 $("days").onchange=()=>{clearDates(true);hPage=0;historyRender()};
 let manual=false;
 $("refresh").onclick=async()=>{
   if(!valid()||manual)return;
   manual=true;$("refresh").disabled=true;
   const utils=refresh();
   try{await loadTasks({valid});needsReload=false;refreshProduction()}
   catch{await utils;if(valid())$("status").textContent+=" Αποτυχία ανανέωσης Production."}
   finally{manual=false;$("refresh").disabled=false}
 };
 // Follow the existing scheduler. Repainting Production filters does not trigger a network read.
 let lastRows;
 const updates=new MutationObserver(()=>{
   if(!valid()||lastRows===state.tasksData)return;
   lastRows=state.tasksData;refreshProduction();
   if(!manual&&!tab.hidden&&tab.getClientRects().length)refresh();
 });
 const kpi=new MutationObserver(()=>render());
 function switchMode(on){
   enabled=on;
   root.hidden=!on;tab.classList.toggle("ux-unified",on);
   if(on)$("top").append(toggle);else tab.prepend(toggle);
   toggle.textContent=on?"← Production Tasks":"Unified Tasks";
   toggle.setAttribute("aria-pressed",String(on));
   if(on){
     lastRows=state.tasksData;
     const table=tab.querySelector("#tasksTable"),done=tab.querySelector("#kpiDone");
     if(table)updates.observe(table,{childList:true,subtree:true});
     if(done)kpi.observe(done,{childList:true,characterData:true,subtree:true});
     refreshProduction();refresh();
   }else{
     selected.clear();updates.disconnect();kpi.disconnect();utilityRows=[];completed=null;
     controller?.abort();hController?.abort();pick?.close();hPick?.close();
     past.close();info.close();utilityDialog?.close();
   }
 }
 return {dispose(){
   disposed=true;switchMode(false);pick?.destroy();hPick?.destroy();root.remove();toggle.remove();
 }};
};
