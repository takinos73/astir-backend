// Optional controls for active work only. Never infer identity from display names.
window.taskAssignments=function({root,put,button,assign,valid,refresh,host,person,redraw}){
 const scopes=["All Tasks","My Tasks","Unassigned"];
 let data,prod,util,scope=scopes[0],busy=false,dialog,notice="",barControls,undo=[];
 const selected=new Set();
 const canEdit=t=>data?.manage&&t.shown?.length&&t.job?.kind!=="BD";
 const sum=steps=>steps.reduce((n,s)=>n+Number(s.minutes||0),0);
 const names=steps=>[...new Set(steps.map(s=>s.name).filter(Boolean))];
 const checkbox=(box,title,checked,change)=>{
   const el=put(box,"input","","ua-check");
   el.type="checkbox";el.checked=checked;el.setAttribute("aria-label",title);
   el.onchange=()=>change(el.checked);
   return el;
 };
 function reset(){
   scope=scopes[0];selected.clear();notice="";
 }
 function load(snapshot){
   data=snapshot;
   host.hidden=!data;
   selected.clear();
   if(!data){reset();return}
   prod=new Map(data.production.map(s=>[s.key,s]));
   util=new Map();
   for(const s of data.utilities){
     const key=s.kind+":"+s.number;
     if(!util.has(key))util.set(key,[]);
     util.get(key).push(s);
   }
 }
 function decorate(rows){
   if(!data)return rows;
   return rows.map(t=>{
     let parts=[];
     if(t.record&&!t.record.packReadyToClose){
       const members=t.members||[t.record];
       parts=members.map(r=>{
         const s=prod.get(String(r.id));
         return s&&{...s,title:r.task,minutes:r.duration_min,idx:r.preventive_package_task_order};
       });
       if(parts.some(s=>!s))parts=[];
     }else if(t.job){
       const j=t.job;
       parts=(util.get(j.kind+":"+j.number)||[]).filter(s=>j.task_index==null||s.idx===j.task_index);
     }
     if(!parts.length)return t;
     parts.sort((a,b)=>a.idx-b.idx);
     return {...t,parts,people:names(parts)};
   });
 }
 function relevant(s,value){
   return (scope===scopes[0]||(scope===scopes[1]?s.person===data.me:!s.person))&&
     (!value||(value==="unknown"?!s.person:value==="name:"+s.name));
 }
 function matches(t,value){
   if(!data)return undefined;
   if(!t.parts)return scope===scopes[0]&&(!value||(value==="unknown"?!t.people.length:t.people.some(n=>"name:"+n===value)));
   return t.parts.some(s=>relevant(s,value));
 }
 function project(rows,value){
   if(!data)return rows;
   return rows.map(t=>{
     if(!t.parts)return t;
     const shown=t.parts.filter(s=>relevant(s,value));
     return {...t,shown,people:names(shown),minutes:t.kind==="PP"?sum(shown):t.minutes,
       unit:t.kind==="PP"&&shown.length<t.parts.length?t.unit+" · "+shown.length+"/"+t.parts.length+" εκκρεμή":t.unit};
   });
 }
 function toolbar(bar,slice,all){
   if(!data)return;
   host.replaceChildren();
   const group=put(host,"div","","ux-group");
   for(const label of scopes){
     const b=button(group,label,()=>{reset();scope=label;person.value="";redraw()});
     b.setAttribute("aria-pressed",String(label===scope));
   }
   const parts=all.flatMap(t=>t.shown||[]);
   const stats=put(host,"div","","ux-flex ua-load");
   put(stats,"span","Χωρίς ανάθεση · "+parts.filter(s=>!s.person).length);
   put(stats,"b","Εκτίμηση · "+sum(parts)+" min");
   if(data.manage&&undo.length)button(stats,"↶ Αναίρεση ανάθεσης",restore).disabled=busy;
   if(notice)put(host,"div",notice,"ua-notice").setAttribute("role","status");
   if(!data.manage)return;
   const eligible=slice.filter(canEdit);
   const id=t=>t.source+":"+t.shown.map(s=>s.key).join(",");
   const ids=new Set(eligible.map(id));
   for(const key of selected)if(!ids.has(key))selected.delete(key);
   const wrap=put(bar,"div","","ux-flex");
   const label=put(wrap,"label","","ux-flex");
   const tick=checkbox(label,"Επιλογή σελίδας",false,on=>{
     selected.clear();
     if(on)for(const t of eligible)selected.add(id(t));
     redrawPage();
   });
   put(label,"span","Επιλογή σελίδας");
   const total=put(wrap,"small");
   const active=()=>eligible.filter(t=>selected.has(id(t)));
   const bulk=button(wrap,"Bulk Assign",()=>open(active(),true),"ux-primary");
   const boxes=new Map();
   function redrawPage(){
     const picked=active().flatMap(t=>t.shown);
     tick.disabled=!eligible.length||busy;
     tick.checked=!!selected.size&&selected.size===eligible.length;
     tick.indeterminate=!!selected.size&&!tick.checked;
     for(const [key,box] of boxes){
       box.checked=selected.has(key);
       box.closest(".ux-row").classList.toggle("ua-selected",box.checked);
     }
     bulk.disabled=!picked.length||busy;
     total.textContent=picked.length?picked.length+" επιλεγμένα · "+sum(picked)+" min":"";
   }
   barControls={id,boxes,redrawPage};
   redrawPage();
 }
 function controls(t,asset,cell,actions){
   if(!data||!t.shown)return;
   const free=t.shown.filter(s=>!s.person).length;
   if(free===t.shown.length)cell.firstChild.textContent="Χωρίς ανάθεση";
   else if(free)put(cell,"small",free+" χωρίς ανάθεση");
   if(!canEdit(t))return;
   const {id,boxes,redrawPage}=barControls,key=id(t);
   const box=checkbox(asset,"Επιλογή "+t.ref,selected.has(key),on=>{
     if(on)selected.add(key);else selected.delete(key);
     redrawPage();
   });
   asset.prepend(box);boxes.set(key,box);
   if(box.checked)asset.closest(".ux-row").classList.add("ua-selected");
   const title=t.kind==="PP"?"Assign PP":free?"Assign":"Reassign";
   button(actions,title,()=>open([t],false),"ua-assign").disabled=busy;
 }
 async function restore(){
   if(!valid()||busy||!data?.manage||!undo.length||!confirm("Αναίρεση της τελευταίας ανάθεσης;"))return;
   busy=true;
   const results=[];
   try{
     for(const change of undo){
       if(!valid())return;
       try{
         await assign(change);
         results.push(change.source+" ✓ Η ανάθεση αναιρέθηκε.");
       }catch{
         results.push(change.source+" · Δεν επιβεβαιώθηκε αναίρεση. Έλεγξε για νεότερες αλλαγές.");
       }
     }
     if(valid())await refresh();
   }finally{
     undo=[];busy=false;
     if(valid()){
       notice=results.join(" / ");
       if(!data)alert(notice);
       redraw();
     }
   }
 }
 function open(tasks,batch){
   if(!valid()||busy||!data?.manage||!tasks.length||dialog?.open)return;
   const d=dialog=put(root,"dialog","","ua-dialog");
   d.setAttribute("aria-label","Ανάθεση εργασιών");
   d.onclose=()=>{d.remove();if(dialog===d)dialog=null};
   d.oncancel=e=>{if(busy)e.preventDefault()};
   const head=put(d,"div","","ux-cap");
   put(head,"b",batch?"Μαζική ανάθεση":tasks[0].ref+" · "+tasks[0].asset);
   const close=button(head,"×",()=>d.close());
   close.setAttribute("aria-label","Κλείσιμο");
   const pad=put(d,"div","","ux-pad ua-form");
   const line=put(pad,"div","","ux-bar");
   put(line,"b",batch?"Επιλεγμένες εγγραφές · "+tasks.length:tasks[0].title);
   const toggle=button(line,"",()=>{
     const on=entries.some(e=>!e.box.checked);
     for(const e of entries)e.box.checked=on;
     update();
   });
   const list=put(pad,"div","","ux-panel ua-items");
   const entries=tasks.flatMap(t=>(batch?t.shown:t.parts).map(s=>{
     const row=put(list,"label","","ua-item");
     const box=checkbox(row,s.title,t.shown.includes(s),update);
     const text=put(row,"span");
     put(text,"b",s.title);
     put(text,"small",[t.source,t.ref,s.name||"Χωρίς ανάθεση"].join(" · "));
     if(s.minutes!=null)put(row,"span",s.minutes+" min");
     return {box,s,source:t.source};
   }));
   toggle.hidden=entries.length<2;
   const total=put(pad,"b","","ua-load");
   const label=put(pad,"label","Ανάθεση σε");
   const who=put(label,"select");
   who.add(new Option("Επίλεξε τεχνικό ή συνεργείο",""));
   for(const p of data.people)who.add(new Option(p.name+(Number(p.id)===data.me?" (εγώ)":""),p.id));
   who.add(new Option("Αφαίρεση ανάθεσης","0"));
   who.onchange=update;
   const warning=put(pad,"div","","ua-note");
   const foot=put(pad,"div","","ux-bar");
   const cancel=button(foot,"Ακύρωση",()=>d.close());
   const save=button(foot,"Αποθήκευση",submit,"ux-primary");
   const changes=()=>entries.filter(e=>e.box.checked&&e.s.person!==(Number(who.value)||null));
   function update(){
     const picked=entries.filter(e=>e.box.checked);
     const affected=changes();
     const replaces=affected.filter(e=>e.s.person).length;
     total.textContent=picked.length+" / "+entries.length+" επιλεγμένα · "+sum(picked.map(e=>e.s))+" min";
     toggle.textContent=picked.length===entries.length?"Αποεπιλογή όλων":"Επιλογή όλων";
     save.textContent=who.value==="0"?"Αφαίρεση ανάθεσης":"Αποθήκευση";
     save.disabled=!who.value||!affected.length||affected.length>100;
     warning.textContent=[
       affected.length>100?"Επίλεξε έως 100 εργασίες.":"",
       who.value&&replaces?"Θα αλλάξουν "+replaces+" υπάρχουσες αναθέσεις.":"",
       tasks.some(t=>["PP","Preventive"].includes(t.kind))?"Η ανάθεση συνεχίζεται στους επόμενους κύκλους για τα ίδια βήματα.":"",
       new Set(affected.map(e=>e.source)).size>1?"Production και Utilities αποθηκεύονται χωριστά.":"",
       "Το ιστορικό εκτέλεσης διατηρείται."
     ].filter(Boolean).join(" ");
   }
   async function submit(){
     if(busy||save.disabled||!valid()||!data?.manage)return;
     busy=true;
     const jobs=changes(),person=Number(who.value)||null;
     undo=[];
     pad.inert=true;close.disabled=true;cancel.disabled=true;
     warning.textContent="Αποθήκευση…";
     const results=[];
     try{
       for(const source of ["Production","Utilities"]){
         const items=jobs.filter(e=>e.source===source).map(({s})=>({key:s.key,stamp:s.stamp}));
         if(!items.length||!valid())continue;
         try{
           const receipt=await assign({source,items,person});
           if(receipt?.length)undo.push({source,items:receipt});
           results.push(source+" ✓ "+items.length);
         }catch(err){
           results.push(source+(err.status===409?" · άλλαξαν δεδομένα, έλεγξε ξανά":" · δεν επιβεβαιώθηκε η αποθήκευση"));
         }
       }
       selected.clear();
       if(valid())await refresh();
     }finally{
       busy=false;
       if(valid()){
         const message=results.join(" / ");
         if(data){notice=message;redraw()}
         if(!data||results.some(r=>!r.includes("✓"))){
           pad.inert=false;pad.replaceChildren();close.disabled=false;
           put(pad,"b",message);put(pad,"p","Έλεγξε τις αναθέσεις με Ανανέωση πριν επαναλάβεις την ενέργεια.");
           button(pad,"Κλείσιμο",()=>d.close());
         }else d.close();
       }
     }
   }
   update();d.showModal();
 }
 return {load,decorate,matches,project,toolbar,controls,reset,filterName:()=>data?scope:"",close:()=>dialog?.close()};
};

