// Opt-in unified view. Leave the existing Tasks DOM, filters and Production data intact.
window.mountUnifiedTasks=function({active,request,load,assign,role,plannerTasks=false,technicianDone=false,unifiedDefault=false}){
 const planner=role==="planner"&&plannerTasks;
 const team=role!=="admin";
 const tab=document.getElementById("tab-tasks");
 if(!tab||!active()||document.getElementById("unified-tasks"))return;
 const put=(p,tag,text="",cls="")=>{
   const n=document.createElement(tag);n.textContent=text;n.className=cls;p.append(n);return n;
 };
 const button=(p,title,click,cls="")=>{
   const b=put(p,"button",title,cls);b.type="button";b.onclick=click;return b;
 };
 const toggle=unifiedDefault?null:button(tab,"Unified Tasks",()=>switchMode(!enabled),"ux-switch");
 if(toggle)tab.prepend(toggle);
 const root=put(tab,"div","","ux");root.id="unified-tasks";root.hidden=true;
 const $=key=>root.querySelector("#ux-"+key);
 root.innerHTML=`
 <div class="ux-bar"><div><h2>Maintenance Tasks</h2><small>Production & Utilities · <span id="ux-scope"></span></small></div>
 <div class="ux-flex" id="ux-top"><button id="ux-refresh">↻ Ανανέωση</button><button id="ux-brief">☀ Daily Brief</button>
 <button id="ux-add" class="ux-primary">＋ New Task</button></div></div>
 <div id="ux-status" role="status"></div>
 <div class="ux-stats" id="ux-stats"></div>
 <div class="ux-panel ux-tools">
 <div id="ux-assignments" class="ux-bar" hidden></div>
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
 <div id="ux-results"></div>
 <dialog id="ux-past"><div class="ux-cap"><b>Executed Tasks</b><button id="ux-close" aria-label="Close History">×</button></div>
 <div class="ux-pad">
 <div class="ux-tools ux-panel"><div class="ux-bar"><div class="ux-group" id="ux-hSources"></div><div class="ux-flex"><button id="ux-hRefresh">↻ Ανανέωση</button><button id="ux-hPrint">Print</button></div></div>
 <div class="ux-flex"><select id="ux-days" aria-label="History period"><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All dates</option></select>
 <select id="ux-hType" aria-label="History type"></select><input id="ux-hSearch" type="search" aria-label="Search history" placeholder="Free Text Search">
 <select id="ux-tech" aria-label="All technicians"></select>
 <input id="ux-hPeriod" placeholder="Select period" aria-label="Execution period" readonly><button id="ux-hClear" aria-label="Clear execution period" hidden>×</button>
 <button id="ux-hReset">Reset</button></div></div>
 <div id="ux-hStatus" role="status"></div><div id="ux-hResults"></div><div class="ux-flex" id="ux-summary"></div></div></dialog>
 <dialog id="ux-info"><div class="ux-cap"><b id="ux-infoTitle"></b><button id="ux-dismiss" aria-label="Close">×</button></div><div class="ux-pad" id="ux-content"></div></dialog>`;
 $("scope").textContent=role==="technician"?"Technician · Utilities · Όλες οι εργασίες"+(technicianDone?" · Done μόνο στις αναθέσεις μου":" · Ανάγνωση"):
   planner?"Planner · Utilities Tasks":team?"Planner · Utilities μόνο για ανάγνωση":"Admin";
 const productionAdd=tab.querySelector("#addTaskBtn");
 if(team){
   $("add").textContent="＋ Production Task";
   $("add").hidden=!unifiedDefault||!productionAdd||productionAdd.hidden||productionAdd.disabled||
     getComputedStyle(productionAdd).display==="none";
 }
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
       if(prior){prior.members.push(t);prior.minutes+=item.minutes;prior.search+=" "+item.search;continue}
       item.members=[t];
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
 const assignments=window.taskAssignments?.({root,put,button,assign,valid,refresh,
   host:$("assignments"),person:$("assignee"),redraw:()=>{page=0;render()}});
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
 const searchText=t=>norm(join(t.title,t.asset,t.loc,t.unit,t.ref,t.search,...t.people));
 const matches=(t,q)=>!q||searchText(t).includes(q);
 const within=(t,r)=>!r||t.date>=r[0]&&t.date<=r[1];
 const bySource=(t,s)=>s==="All"||s===t.source;
 const late=t=>!!t.date&&t.date<day(0);
 function refreshProduction(){
   if(!valid())return;
   productionRows=production([...(state.tasksData||[]),...(typeof preventivePacksReadyToClose==='undefined'?[]:preventivePacksReadyToClose)],false);
   render();
 }
 let completedValue;
 function completedCount(){
   if(source!=="Production"&&completed===null)return null;
   const doneP=Number(document.getElementById("kpiDone")?.textContent);
   return (source==="Utilities"?0:doneP)+(source==="Production"?0:completed);
 }
 function render(){
   if(!valid())return;
   const base=productionRows.concat(utilityRows).filter(t=>bySource(t,source));
   const pool=assignments?.decorate(base)??base;
   const groups=new Map(pool.filter(t=>t.group).map(t=>[t.groupKey,join(t.group,t.source)]));
   const sorted=m=>new Map([...m].sort((a,b)=>a[1].localeCompare(b[1],"el",{numeric:true})));
   select("group",sorted(groups),"All Systems / Lines");
   const scoped=pool.filter(t=>!$("group").value||t.groupKey===$("group").value);
   select("target",sorted(new Map(scoped.map(t=>[t.key,join(t.asset,t.loc,t.source)]))),"All Machines / Equipment");
   const targets=scoped.filter(t=>!$("target").value||t.key===$("target").value);
   const names=targets.flatMap(t=>t.people.map(n=>["name:"+n,n]));
   const options=sorted(new Map(names));
   if(targets.some(t=>!t.people.length||t.parts?.some(s=>!s.person)))options.set("unknown","Χωρίς στοιχεία ανάθεσης");
   select("assignee",options,"All technicians");
   const person=$("assignee").value,q=norm($("search").value);
   const today=day(0),limit=day(7);
   const overdue=t=>!!t.date&&t.date<today;
   const soon=t=>t.date>=today&&t.date<=limit;
   current=targets.filter(t=>(!type||t.kind===type)&&matches(t,q)&&within(t,range)&&
     (assignments?.matches(t,person)??(!person||(person==="unknown"?!t.people.length:t.people.some(n=>"name:"+n===person))))&&
     (quick==="This Week"?soon(t):quick==="Today"?t.date===today:quick==="Overdue"?overdue(t):true))
     .sort((a,b)=>Number(b.kind==="Breakdown")-Number(a.kind==="Breakdown")||(a.date||"9999").localeCompare(b.date||"9999"));
   const numbers=[current.length,current.filter(overdue).length,current.filter(soon).length,completedCount()];
   const stats=$("stats");stats.replaceChildren();
   ["Filtered tasks","Overdue","Due ≤ 7 days","Completed · "+source].forEach((label,i)=>{
     const b=button(stats,label,()=>{
       if(i===3)return openHistory(true);
       clearDates(false);quick=["All","Overdue","This Week"][i];page=0;render();
     });
     const value=put(b,"b",numbers[i]??"—");
     if(i===3)completedValue=value;
   });
   choices("sources",sources,source,v=>{source=v;$("group").value=$("target").value=$("assignee").value="";page=0;render()});
   choices("types",types,type,v=>{type=v===type?"":v;page=0;render()});
   choices("quick",["All","Today","This Week","Overdue"],quick,v=>{clearDates(false);quick=v;page=0;render()});
   if(assignments)current=assignments.project(current,person);
   list(false);
 }
 let historyPending=new Set(),historyFailed=new Set(),showHistorySource;
 const historyText=new WeakMap();
 function matchesHistory(t,q){
   if(!q)return true;
   if(!historyText.has(t))historyText.set(t,searchText(t));
   return historyText.get(t).includes(q);
 }
 function historyRender(){
   if(!valid())return;
   choices("hSources",sources,hSource,v=>{hSource=v;hPage=0;showHistorySource()});
   const waiting=hSource==="All"?historyPending.size>0:historyPending.has(hSource);
   $("hPrint").disabled=waiting||(hSource==="All"?historyFailed.size>0:historyFailed.has(hSource));
   const q=norm($("hSearch").value);
   const pool=historyRows.filter(t=>bySource(t,hSource));
   const names=[...new Set(pool.flatMap(t=>t.people))].sort();
   if(waiting&&$("tech").value&&!names.includes($("tech").value))names.push($("tech").value);
   select("tech",new Map(names.map(n=>[n,n])),"All technicians");
   const tech=$("tech").value,kind=$("hType").value;
   executed=pool.filter(t=>(!tech||t.people.includes(tech))&&(!kind||t.kind===kind)&&matchesHistory(t,q));
   list(true);
   $("summary").replaceChildren();
   for(const kind of types){
     const subset=executed.filter(t=>t.kind===kind);
     paint(put($("summary"),"b",kind+" · "+subset.length+" / "+subset.reduce((n,t)=>n+(t.minutes||0),0)+" min","ux-badge"),kind);
   }
 }
 function list(h){
   const rows=h?executed:current,host=$(h?"hResults":"results");
   const last=Math.max(0,Math.ceil(rows.length/20)-1);
   const p=h?(hPage=Math.min(hPage,last)):(page=Math.min(page,last));
   host.replaceChildren();
   const bar=put(host,"div","","ux-bar ux-caption");
   put(bar,"b",h?"Executions":"Active Tasks");
   put(bar,"small",rows.length+(h?" executions":" tasks")+" · "+(h?hSource:source));
   const cards=put(host,"div","","ux-panel");
   const head=put(cards,"div","","ux-row ux-head");
   for(const s of ["Machine / Area","Task · Section / Unit","Type",h?"Executed":"Due date",h?"Executed by":"Technician","Actions"])put(head,"span",s);
   if(!rows.length)put(cards,"div",h&&$("hStatus").textContent?"Αναμονή δεδομένων ή ελλιπές ιστορικό.":"Δεν υπάρχουν εγγραφές για την επιλογή σου.","ux-pad");
   const slice=rows.slice(p*20,p*20+20);
   if(!h)assignments?.toolbar(bar,slice,rows);
   for(const t of slice){
     const row=put(cards,"div","","ux-row");paint(row,t.kind);
     if(h&&t.kind==="Planned")row.classList.add("ux-planned-history");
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
     const personCell=cell("person",t.people.join(", ")||"—");
     const actions=put(row,"div","","ux-actions");
     if(h&&historyPending.has(t.source))actions.inert=true;
     button(actions,"View",()=>view(t,h));
     if(!h)assignments?.controls(t,asset,personCell,actions);
     if(h&&t.job?.kind==="PM"){
       if((!team||planner)&&t.job.reopen_version){
         const undo=button(actions,"↶",()=>undoUtilityPM(t));
         undo.title="Undo";undo.setAttribute("aria-label","Undo "+t.ref);
       }
       const print=button(actions,"⎙",()=>printUtilityPM(t));
       print.title="Print";print.setAttribute("aria-label","Print "+t.ref);
     }
     if(h&&t.record){
       if(role!=="technician"&&!t.record.breakdown_id&&!t.record.scheduled_maintenance_id&&["Planned","Preventive"].includes(t.kind)){
         button(actions,"↶",async()=>{
           if(valid()&&await undoExecution(t.record.id)&&valid())invalidateHistory();
         }).title="Undo";
       }
       button(actions,"⎙",()=>printExecution(t.record.id)).title="Print";
     }
   }
   if(last){
     const foot=put(host,"div","","ux-bar ux-caption");
     function go(n){if(h)hPage=n;else page=n;list(h);host.scrollIntoView({block:"start"})}
     button(foot,"‹ Previous",()=>go(p-1)).disabled=!p;
     put(foot,"b",(p+1)+" / "+(last+1));
     button(foot,"Next ›",()=>go(p+1)).disabled=p===last;
   }
 }
 function executionStamp(t){
   return new Date(t.job.finished).toLocaleString("el-GR",{timeZone:"Europe/Athens",dateStyle:"short",timeStyle:"short"});
 }
 function undoUtilityPM(t){
   const j=t.job;
   if(!valid()||!past.open||(team&&!planner)||!j.reopen_version)return;
   const box=showInfo("Undo · "+t.ref+" · Κύκλος "+j.cycle);
   put(box,"h3",t.title);
   put(box,"p",join(t.asset,t.loc,executionStamp(t),...t.people));
   put(box,"p","Η εργασία θα επιστρέψει στις εκκρεμότητες με προθεσμία "+fmt(j.due)+".");
   const form=put(box,"form","","ux-execution");
   const reason=put(put(form,"label","Αιτία αναίρεσης *"),"textarea");
   reason.required=true;reason.minLength=3;reason.maxLength=500;
   const status=put(form,"div");status.setAttribute("role","alert");
   const footer=put(form,"div","","ux-flex");
   button(footer,"Ακύρωση",()=>info.close());
   const submit=put(footer,"button","↶ Undo","ux-primary");submit.type="submit";
   reason.focus();
   form.onsubmit=async e=>{
     e.preventDefault();
     if(!valid()||!info.open||submit.disabled)return;
     if(reason.value.trim().length<3){status.textContent="Συμπλήρωσε τουλάχιστον 3 χαρακτήρες.";return}
     submit.disabled=true;status.textContent="Αναίρεση…";
     try{
       const result=await request(j.system_code,j.code,{op:"REOPEN",id:j.id,kind:"PM",cycle:j.cycle,
         version:j.reopen_version,revision:j.revision,reason:reason.value.trim()},AbortSignal.timeout(15000),{preventive:true});
       if(!result.number)throw Error();
       if(!valid())return;
       if(form.isConnected&&info.open)info.close();
       refreshAfterWrite();
     }catch(err){
       if(!valid())return;
       status.textContent=err.status===409?"Ο κύκλος άλλαξε ή δεν επιτρέπεται πλέον αναίρεση. Ανανέωσε το ιστορικό.":
         "Δεν επιβεβαιώθηκε η αναίρεση. Έλεγξε το ιστορικό πριν δοκιμάσεις ξανά.";
       refreshAfterWrite();
     }
   };
 }
 function printUtilityPM(t){
   if(!valid()||!past.open)return;
   const w=window.open("","_blank");
   if(!w)return alert("Επίτρεψε τα αναδυόμενα παράθυρα για εκτύπωση.");
   w.opener=null;
   const j=t.job,sheet=w.document.body;
   w.document.title="astir-cmms_"+t.ref+"_C"+j.cycle+"Report";
   w.document.documentElement.lang="el";
   sheet.style.cssText="margin:30px;font:14px/1.6 Segoe UI,sans-serif;color:#142d46;overflow-wrap:anywhere;white-space:pre-wrap";
   put(sheet,"b",join("ASTIR CMMS","Utilities",t.ref,"Κύκλος "+j.cycle));
   put(sheet,"h2",t.title);
   put(sheet,"p",join(t.group,j.location_name,j.area_name,j.code,t.asset,j.serial_number&&"SN "+j.serial_number));
   put(sheet,"hr");
   for(const [label,value] of [["Προθεσμία",fmt(j.due)],["Εκτέλεση",executionStamp(t)],
     ["Τεχνικός",t.people.join(", ")],["Διάρκεια",t.minutes+" min"],["Παρατηρήσεις",j.execution_note]]){
     if(value){const line=put(sheet,"p");put(line,"b",label+"  ");put(line,"span",value)}
   }
   w.onafterprint=()=>w.close();w.print();
 }
 function technicianOrder(box,t,h){
   const j=t.job,bd=j.kind==="BD",pm=["PM","PP"].includes(j.kind);
   if(j.instructions)put(box,"p",j.instructions,"ux-instructions");
   if(h)return;
   if(bd&&j.started)put(box,"p","Έναρξη βλάβης · "+new Date(j.started).toLocaleString("el-GR"));
   const actions=put(box,"div","","ux-flex");
   button(actions,"Print Work Order",()=>{
     if(!valid())return;
     const w=window.open("","_blank");
     if(!w)return alert("Επίτρεψε τα αναδυόμενα παράθυρα για εκτύπωση.");
     w.opener=null;
     w.document.title="astir-cmms_"+t.ref+"Report";
     const sheet=w.document.body;
     sheet.style.cssText="font:12pt/1.5 Segoe UI,sans-serif;color:#142d46;overflow-wrap:anywhere;white-space:pre-wrap";
     put(sheet,"strong",join("ASTIR CMMS","Utilities",t.ref));
     for(const el of box.querySelectorAll(":scope > h3,:scope > p"))put(sheet,el.localName,el.textContent);
     put(sheet,"hr");put(sheet,"p","Χρόνος εργασίας ____________________");
     put(sheet,"p","Παρατηρήσεις\n\n\n\nΥπογραφή ____________________");
     w.onafterprint=()=>w.close();w.print();
   });
   if(!j.execution){
     put(box,"p",bd?"Το Done απαιτεί ανάθεση σε εσένα και βλάβη σε εξέλιξη.":"Το Done είναι διαθέσιμο μόνο σε εργασίες που σου έχουν ανατεθεί.");
     return;
   }
   if(j.kind==="PP"){
     const {id,revision,version}=j.execution;
     const steps=utilityRows.map(r=>r.job).filter(x=>x.kind==="PP"&&x.code===j.code&&x.system_code===j.system_code&&
       x.cycle===j.cycle&&x.execution?.id===id&&x.execution.version===version&&x.execution.revision===revision)
       .map(x=>({index:x.execution.index,title:x.title,minutes:x.minutes,detail:x.instructions})).sort((a,b)=>a.index-b.index);
     if(steps.length>1)button(actions,"✓ Bulk Done · Οι αναθέσεις μου",()=>window.openPackageBulk({
       parent:info,title:t.ref,steps,
       save:payload=>{
         if(!valid())throw Error("Session changed");
         return request(j.system_code,j.code,{...payload,op:"BULK_DONE",id,revision,version,note:""},
           AbortSignal.timeout(30000),{preventive:true});
       },
       after:()=>{if(valid()){info.close();refreshAfterWrite()}}
     }));
   }
   const form=put(box,"form","","ux-execution");
   const input=(title,kind)=>{
     const label=put(form,"label",title),field=put(label,"input");
     field.type=kind;field.required=true;return field;
   };
   let start,end,actual,execution;
   if(bd){
     start=input("Έναρξη εργασίας","datetime-local");end=input("Λήξη εργασίας","datetime-local");
     const local=d=>date(d)+"T"+d.toTimeString().slice(0,5);
     if(j.started)start.min=local(new Date(Math.ceil(Date.parse(j.started)/60000)*60000));
     end.value=local(new Date());
   }else{
     execution=window.utilityExecutionTime(form,true);
     actual=input("Πραγματικός χρόνος (λεπτά)","number");actual.min=1;actual.max=pm?9999:99999;
   }
   const notes=put(put(form,"label","Σχόλια εκτέλεσης"+(bd?" *":"")),"textarea");
   notes.maxLength=bd?1000:pm?500:1500;notes.required=bd;
   const message=put(form,"div");message.setAttribute("role","alert");
   const submit=put(form,"button","✓ Done","ux-primary");submit.type="submit";
   form.onsubmit=async e=>{
     e.preventDefault();
     if(!valid()||submit.disabled)return;
     const payload={...j.execution,op:"DONE"};
     if(execution&&!execution(payload,message))return;
     if(bd){
       const a=new Date(start.value),b=new Date(end.value);
       if(!notes.value.trim()||!(a<b&&b<=new Date())||b-a>9999*60000){
         message.textContent="Έλεγξε ώρες και σχόλια. Η λήξη πρέπει να είναι μετά την έναρξη και μέχρι τώρα.";return;
       }
       Object.assign(payload,{workStart:a.toISOString(),workEnd:b.toISOString(),note:notes.value.trim()});
     }else Object.assign(payload,{actual:Number(actual.value),[pm?"note":"comment"]:notes.value.trim()});
     if(!confirm("Ολοκλήρωση εργασίας "+t.ref+";"))return;
     submit.disabled=true;message.textContent="Αποθήκευση…";
     try{
       await request(j.system_code,j.code,payload,AbortSignal.timeout(15000),{breakdowns:bd,preventive:pm});
       if(!valid())return;
       if(form.isConnected&&info.open)info.close();
       refreshAfterWrite();
     }catch(err){
       if(!valid())return;
       const errors={executionDate:"Η εκτέλεση πρέπει να είναι εντός 7 ημερών και μετά τον προηγούμενο κύκλο.",workWindow:"Οι ώρες πρέπει να είναι μέσα στο διάστημα της βλάβης.",
         workOverlap:"Υπάρχει επικάλυψη με άλλη εργασία.",workBusy:"Δοκίμασε ξανά σε λίγο."};
       message.textContent=errors[err.reason]||(err.status===409?"Η εργασία άλλαξε. Κλείσε το παράθυρο και πάτησε Ανανέωση.":
         "Δεν επιβεβαιώθηκε η ολοκλήρωση. Έλεγξε το History και ανανέωσε τη λίστα.");
       submit.disabled=!errors[err.reason];
     }
   };
 }
 function view(t,h){
   if(!valid())return;
   if(t.job&&team&&!planner){
     const own=role==="technician"&&technicianDone;
     const box=showInfo(join(t.ref,own?"Utilities":"Utilities · Μόνο ανάγνωση"));
     put(box,"h3",t.title);
     put(box,"p",join(t.asset,t.loc,t.unit));
     put(box,"p",join(t.kind,t.status,fmt(t.date),t.minutes!=null?t.minutes+" min":""));
     put(box,"p",join(h?"Εκτέλεση":"Ανάθεση",...t.people));
     if(own)technicianOrder(box,t,h);
     return;
   }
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
   const ctx={d,body,put,button,readOnly:team,plannerTasks:planner,item:{...job,kind:job.target_kind},row:{code:job.system_code,name:job.system},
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
 function refreshAfterWrite(){refresh();invalidateHistory()}
 async function refresh(){
   if(!valid())return;
   controller?.abort();
   const next=controller=new AbortController();
   $("status").textContent="Ανανέωση Utilities…";
   try{
     const result=await load(AbortSignal.any([next.signal,AbortSignal.timeout(15000)]),false);
     if(!valid()||next!==controller)return;
     utilityRows=result.rows.map(j=>utility(j,false));completed=result.completed;
     assignments?.load(result.assignments);
     $("status").textContent=result.assignments===null?"Οι αναθέσεις δεν φορτώθηκαν. Πάτησε Ανανέωση.":"";
   }catch(e){
     if(!valid()||next!==controller)return;
     utilityRows=[];completed=null;
     assignments?.load(null);
     $("status").textContent="Τα Utilities δεν φορτώθηκαν. Η λίστα είναι ελλιπής. Δοκίμασε Ανανέωση.";
   }finally{
     if(controller===next)controller=null;
   }
   refreshProduction();
 }
 // One recent result per source, scoped to this signed-in workspace only.
 const recent=new Map();
 let previewAfter=0;
 function clearHistoryCache(){
   recent.clear();
   previewAfter=Date.now();
 }
 function periodQuery(){
   const days=$("days").value;
   if(!hRange&&days==="all")return "";
   const [first,last]=hRange||[day(1-Number(days)),day(0)];
   const start=new Date(first+"T00:00:00"),end=new Date(last+"T00:00:00");
   end.setDate(end.getDate()+1);
   return new URLSearchParams({since:start.toISOString(),until:end.toISOString()}).toString();
 }
 function invalidateHistory(){
   clearHistoryCache();
   if(valid()&&past.open)readHistory();
 }
 function readHistory(){
   if(!valid()||!past.open)return;
   hController?.abort();
   const next=hController=new AbortController(),query=periodQuery();
   const pending=new Set(),failed=new Set(),parts=new Map();
   const selected=name=>hSource==="All"||hSource===name;
   function paintHistory(){
     historyRows=[...(parts.get("Production")||[]),...(parts.get("Utilities")||[])]
       .sort((a,b)=>b.date.localeCompare(a.date));
     const wait=[...pending].filter(selected).map(name=>(parts.has(name)?"Ανανέωση ":"Φόρτωση ")+name+"…");
     $("hStatus").textContent=wait.concat([...failed].filter(selected).map(name=>"Δεν φορτώθηκε "+name+". Δοκίμασε Ανανέωση.")).join(" ");
     historyRender();
   }
   async function fetchPart(name){
     // The second source may be requested long after the dialog opened.
     const signal=AbortSignal.any([next.signal,AbortSignal.timeout(20000)]);
     try{
       let rows;
       if(name==="Production"){
         const res=await fetch(API+"/executions"+(query?"?"+query:""),{signal,cache:"no-store"});
         if(!res.ok)throw Error();
         rows=production(await res.json(),true);
       }else{
         rows=(await load(signal,true,query)).rows.map(j=>utility(j,true));
       }
       if(!valid()||!past.open||next!==hController||next.signal.aborted)return;
       parts.set(name,rows);
       if(!team||name==="Production")recent.set(name,{query,rows,at:Date.now()});
     }catch{
       if(!valid()||!past.open||next!==hController||next.signal.aborted)return;
       failed.add(name);parts.delete(name);recent.delete(name);
     }
     pending.delete(name);
     if(selected(name))paintHistory();
   }
   historyPending=pending;historyFailed=failed;
   showHistorySource=()=>{
     if(!valid()||!past.open||next!==hController)return;
     for(const name of ["Production","Utilities"]){
       if(!selected(name)||pending.has(name)||parts.has(name)||failed.has(name))continue;
       pending.add(name);
       const cached=recent.get(name);
       if(cached?.query===query&&Date.now()-cached.at<60000)parts.set(name,cached.rows);
       else if(name==="Production"){
         const rows=window.workspaceRefresh?.recentExecutions?.(previewAfter);
         if(rows){
           const period=new URLSearchParams(query);
           const from=Date.parse(period.get("since")),to=Date.parse(period.get("until"));
           parts.set(name,production(query?rows.filter(row=>{
             const time=Date.parse(row.executed_at);
             return time>=from&&time<to;
           }):rows,true));
         }
       }
       fetchPart(name);
     }
     paintHistory();
   };
   showHistorySource();
 }
 function openHistory(all){
   if(!valid())return;
   past.showModal();resetHistory(all);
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
       if(hist){hRange=pair;$("days").value="all";hPage=0;readHistory()}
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
   assignments?.reset();
   if(all)source="All";
   $("search").value=$("group").value=$("target").value=$("assignee").value=type="";page=0;quick="All";clearDates(false);render();
 }
 function resetHistory(all=false){
   hSource=source;hPage=0;clearDates(true);
   $("hSearch").value=$("tech").value=$("hType").value="";$("days").value=all?"all":"7";readHistory();
 }
 function printSchedule(){
   if(!valid())return;
   if(manual||(source!=="Production"&&(controller||completed===null))||
      (source!=="Utilities"&&$("status").textContent.includes("Αποτυχία ανανέωσης Production")))
     return alert("Η λίστα δεν είναι έτοιμη για εκτύπωση. Περίμενε ή πάτησε Ανανέωση.");
   if(!current.length)return alert("Δεν υπάρχουν εργασίες για τα επιλεγμένα φίλτρα.");
   const w=window.open("","_blank");
   if(!w)return alert("Επίτρεψε τα αναδυόμενα παράθυρα για εκτύπωση.");
   w.opener=null;
   const doc=w.document;
   doc.title="astir-cmms_TasksReport";
   doc.documentElement.lang="el";
   put(doc.head,"style",`
     @page{size:A4 portrait;margin:13mm 11mm;@bottom-right{content:"ASTIR CMMS   /   " counter(page) " – " counter(pages);font:8pt Arial;color:#475569}}
     body{margin:0;color:#122d48;font:9pt/1.35 "Segoe UI",Arial,sans-serif;overflow-wrap:anywhere}
     header,h2,footer{display:flex;justify-content:space-between;align-items:center;gap:4mm}
     header{border-bottom:2pt solid #13569a;padding-bottom:2mm;font-size:10pt}
     h1{font-size:17pt;margin:3mm 0 1mm}p{margin:1mm 0}
     h2{border-left:4pt solid #1261b5;padding:1.6mm 2mm;background:#eef5fc;font-size:11pt;margin:5mm 0 0;break-after:avoid}
     h2 span{font-size:9pt;white-space:nowrap}
     section+section{break-before:page}
     table{width:100%;border-collapse:collapse;table-layout:fixed;margin:3mm 0}
     thead{display:table-header-group;break-inside:avoid;break-after:avoid}
     tr,footer{break-inside:avoid}th,td{font:8pt/1.26 "Segoe UI",Arial,sans-serif;padding:1.4mm 1mm;border:.6pt solid #9aafc1}
     th{font-weight:700;color:#254565;background:#edf3f9}
     td:nth-child(n+5){text-align:center}
     .machine{font-size:10pt;text-align:left;background:white;border:none;color:#102f50;padding:1mm 0}
     small{display:block;color:#405976;font-size:7.5pt;margin-top:.5mm}
     .subtotal{break-before:avoid;border-top:1.3pt solid #254565;padding-top:1mm;text-align:right;font-weight:700}
     .red{color:#ae1631}.amber{color:#904600}.blue{color:#114fa8}
     i{display:block;margin:auto;width:4mm;height:4mm;border:1pt solid #536b84;border-radius:.6mm}
     footer{margin-top:5mm;padding-top:2mm}footer span{flex:1;border-bottom:.7pt solid #879bb0;padding-bottom:7mm}
   `);
   const body=doc.body,today=day(0);
   const period=range?range.map(fmt).join(" – "):quick==="This Week"?fmt(today)+" – "+fmt(day(7)):
     quick==="Today"?"Σήμερα":quick==="Overdue"?"Εκπρόθεσμες":"Όλες οι ημερομηνίες";
   const filters=[source==="All"?"Production & Utilities":source,"Περίοδος: "+period,type,assignments?.filterName()];
   if(!$("target").value)filters.push("All machines / areas");
   for(const id of ["group","target","assignee"])if($(id).value)filters.push($(id).selectedOptions[0].textContent);
   if($("search").value.trim())filters.push("Αναζήτηση «"+$("search").value.trim()+"»");
   const summary=rows=>{
     const mins=rows.reduce((sum,t)=>sum+(Number(t.minutes)||0),0);
     return rows.length+" εργ. · Εκτίμηση "+(mins?Math.floor(mins/60)+" h "+mins%60+" min":"—");
   };
   // Group the full filtered result, preserving priority within each machine.
   const groups=new Map();
   for(const t of current){
     if(!groups.has(t.groupKey))groups.set(t.groupKey,{rows:[],machines:new Map()});
     const {rows,machines}=groups.get(t.groupKey);
     rows.push(t);
     if(!machines.has(t.key))machines.set(t.key,[]);
     machines.get(t.key).push(t);
   }
   const stamp=fmt(today)+" · "+new Date().toLocaleTimeString("el-GR",{hour:"2-digit",minute:"2-digit",hour12:false});
   const total=summary(current);
   for(const {rows,machines} of groups.values()){
     const block=put(body,"section"),head=put(block,"header");
     put(head,"strong","ASTIR CMMS");
     put(head,"span",stamp);
     put(block,"h1","Maintenance Tasks Schedule");
     put(block,"p",join(...filters));
     put(block,"strong","Σύνολο επιλογής · "+total);
     const group=put(block,"h2");
     const scope=rows[0].record?"LINE":"SYSTEM";
     put(group,"b",scope+": "+(rows[0].group||"—"));
     put(group,"span",rows[0].source);
     for(const tasks of machines.values()){
       const first=tasks[0],table=put(block,"table"),cols=put(table,"colgroup");
       for(const width of [14,12,23,15,10,12,9,5])put(cols,"col").style.width=width+"%";
       const thead=put(table,"thead");
       const location=first.record?first.record.serial_number&&"SN "+first.record.serial_number:first.loc;
       put(put(thead,"tr"),"th",join(first.asset,location),"machine").colSpan=8;
       const labels=put(thead,"tr");
       const position=first.record?["Section","Unit"]:["Location","Area"];
       for(const label of [...position,"Task","Type","Status","Due Date","Est. Duration","✓"])put(labels,"th",label);
       const tbody=put(table,"tbody");
       for(const t of tasks){
         const row=put(tbody,"tr");
         put(row,"td",t.record?.section||t.job?.location_name||"—");
         put(row,"td",t.record?.unit||t.job?.area_name||"—");
         const task=put(row,"td");
         put(task,"strong",t.title);
         put(task,"small",join(t.ref,t.job?.cycle&&"Κύκλος "+t.job.cycle,...t.people));
         const kind=put(row,"td");
         if(t.record?.type&&t.record.type!==t.kind)put(kind,"div",t.record.type);
         put(kind,"b",t.kind,tone(t.kind));
         const state=late(t)?"Overdue":t.date===today?"Today":t.date&&t.date<=day(7)?"Due soon":"";
         const status=put(row,"td",state||t.status||"Planned",late(t)?"red":"");
         if(state&&t.status&&!["Planned","Scheduled",state].includes(t.status))put(status,"small",t.status);
         put(row,"td",fmt(t.date));
         put(row,"td",Number(t.minutes)>0?t.minutes+" min":"—");
         put(put(row,"td"),"i");
       }
     }
     put(block,"div","Σύνολο "+scope+" · "+summary(rows),"subtotal");
     const foot=put(block,"footer");
     for(const label of ["Τεχνικός","Πραγματικός χρόνος","Υπογραφή"])put(foot,"span",label);
   }
   w.onafterprint=()=>w.close();w.print();
 }
 function printHistory(){
   const rows=executed;
   if(!rows.length)return;
   const w=window.open("","_blank");
   if(!w)return;
   w.opener=null;
   w.document.title="astir-cmms_ExecutedTasksReport";
   const target=w.document.body;
   target.style.cssText="font:13px/1.5 Segoe UI,sans-serif;color:#142d46;overflow-wrap:anywhere";
   put(target,"h2","ASTIR CMMS · Executed Tasks · "+hSource);
   put(target,"p",fmt(day(0))+" · "+rows.length+" εγγραφές");
   put(target,"b",$("hStatus").textContent);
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
   if(!valid())return;
   if(team){
     if(unifiedDefault&&!$("add").hidden)productionAdd?.click();
     return;
   }
   const box=showInfo("New Task");
   put(box,"p","Production · Δημιουργία εργασίας σε μηχάνημα");
   native(box,"＋ Production","addTaskBtn");
   put(box,"p","Utilities · Επίλεξε System → Equipment ή Maintenance Area → View → Planned Tasks.");
   native(box,"Άνοιγμα Utilities →","utilities-open");
 };
 $("history").onclick=()=>openHistory(false);
 $("close").onclick=()=>past.close();
 $("dismiss").onclick=()=>info.close();
 past.onclose=()=>{if(!past.open){hController?.abort();hPick?.close();showHistorySource=null}};
 $("hRefresh").onclick=readHistory;
 $("print").onclick=printSchedule;
 $("hPrint").onclick=printHistory;
 $("reset").onclick=()=>reset();
 $("hReset").onclick=()=>resetHistory();
 $("clear").onclick=()=>{clearDates(false);quick="All";page=0;render()};
 $("hClear").onclick=()=>{clearDates(true);hPage=0;readHistory()};
 $("group").onchange=()=>{$("target").value=$("assignee").value="";page=0;render()};
 $("target").onchange=$("assignee").onchange=$("search").oninput=()=>{page=0;render()};
 select("hType",new Map(types.map(k=>[k,k])),"All types");
 $("hType").onchange=$("hSearch").oninput=$("tech").onchange=()=>{hPage=0;historyRender()};
 $("days").onchange=()=>{clearDates(true);hPage=0;readHistory()};
 let manual=false;
 $("refresh").onclick=async()=>{
   if(!valid()||manual)return;
   manual=true;$("refresh").disabled=true;
   const utils=refresh();
   try{await loadTasks({valid});syncProduction()}
   catch{await utils;if(valid())$("status").textContent+=" Αποτυχία ανανέωσης Production."}
   finally{manual=false;$("refresh").disabled=false}
 };
 // Follow the existing scheduler. Repainting Production filters does not trigger a network read.
 let lastRows,visible=false;
 const onScreen=()=>!tab.hidden&&tab.getClientRects().length>0;
 // Login opens Assets. Defer the first Utilities read until Tasks is actually visible.
 const visibility=new MutationObserver(()=>{
   const shown=onScreen();
   if(shown===visible||disposed||!active())return;
   visible=shown;
   if(!shown)return;
   if(!enabled)switchMode(true);
   else{
     lastRows=state.tasksData;
     refreshProduction();
     refresh();
   }
 });
 function syncProduction(){
   if(!valid()||lastRows===state.tasksData||(unifiedDefault&&!onScreen()))return;
   lastRows=state.tasksData;recent.clear();refreshProduction();
   if(!manual&&onScreen()&&!controller)refresh();
 }
 function takeRender(event){
   if(!valid()||root.hidden||!root.isConnected)return;
   event.preventDefault();
   syncProduction();
 }
 // The optional switch still needs a current Production table when switching back.
 const updates=new MutationObserver(syncProduction);
 const kpi=new MutationObserver(()=>{
   if(!valid()||!onScreen())return;
   if(completedValue)completedValue.textContent=completedCount()??"—";
 });
 function switchMode(on){
   enabled=on;
   root.hidden=!on;tab.classList.toggle("ux-unified",on);
   if(toggle){
     if(on)$("top").append(toggle);else tab.prepend(toggle);
     toggle.textContent=on?"← Production Tasks":"Unified Tasks";
     toggle.setAttribute("aria-pressed",String(on));
   }
   if(on){
     lastRows=state.tasksData;
     const table=tab.querySelector("#tasksTable"),done=tab.querySelector("#kpiDone");
     if(unifiedDefault)tab.addEventListener("cmms:tasks-render",takeRender);
     else if(table)updates.observe(table,{childList:true,subtree:true});
     if(done)kpi.observe(done,{childList:true,characterData:true,subtree:true});
     refreshProduction();refresh();
   }else{
     tab.removeEventListener("cmms:tasks-render",takeRender);
     recent.clear();updates.disconnect();kpi.disconnect();utilityRows=[];completed=null;
     controller?.abort();hController?.abort();pick?.close();hPick?.close();
     past.close();info.close();utilityDialog?.close();assignments?.close();
   }
 }
 if(unifiedDefault){
   visibility.observe(tab,{attributes:true,attributeFilter:["style","hidden","class"]});
   visible=onScreen();
   if(visible)switchMode(true);
 }
 return {clearHistoryCache,dispose(){
   disposed=true;visibility.disconnect();switchMode(false);pick?.destroy();hPick?.destroy();root.remove();toggle?.remove();
 }};
};
