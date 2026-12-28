// Equipment and area details use the loaded inventory. Only the optional profile is fetched.
(() => {
const illustration=(gas)=>`<svg viewBox="0 0 400 200" role="img" aria-label="Ενδεικτικό σκίτσο">
<defs>
<linearGradient id="y" x2=".15" y2="1"><stop stop-color="#ffe375"/><stop offset=".5" stop-color="#ffcb2b"/><stop offset="1" stop-color="#eda710"/></linearGradient>
<linearGradient id="pipe" x2="0" y2="1"><stop stop-color="#b18008"/><stop offset=".25" stop-color="#ffe889"/><stop offset=".6" stop-color="#ffbf1d"/><stop offset="1" stop-color="#a66707"/></linearGradient>
<linearGradient id="steel" x2="0" y2="1"><stop stop-color="#517693"/><stop offset=".24" stop-color="#d0dfeb"/><stop offset=".6" stop-color="#90a5bb"/><stop offset="1" stop-color="#36516b"/></linearGradient></defs>
<g stroke="#7ed7ff" opacity=".4" fill="none"><path d="M22 179H380M44 185h311M34 22v149M29 36h10m-10 135h10M52 15h300M60 10v10m281-10v10" stroke-dasharray="4 2"/></g>
${gas?`<path d="M67 124v49h25v-49m201 0v49h25v-49" fill="#527898" stroke="#92b3c9"/>
<rect x="34" y="95" width="330" height="38" rx="4" fill="url(#pipe)"/>
<g fill="url(#steel)" stroke="#213e59">${[52,103,158,259,281,332].map(x=>'<rect x="'+x+'" y="85" rx="3" width="12" height="58"/>').join('')}
<path d="M115 94h43v40h-43zM126 70h21v26h-21z"/><rect x="131" y="44" width="10" height="27"/>
<rect x="218" y="65" width="11" height="33"/><path d="M285 88h42v52h-42z"/></g>
<g stroke="#ef6c59" stroke-width="6" fill="none"><ellipse cx="136" cy="43" rx="38" ry="10"/><path d="M98 43h76"/></g>
<circle cx="224" cy="48" r="26" fill="#eff8ff" stroke="#7894a9" stroke-width="5"/><path d="M207 52a18 18 0 1 1 34 0" fill="none" stroke="#4b728d" stroke-width="3"/><path d="M224 48l9-10" stroke="#cc3b29" stroke-width="3"/><circle cx="224" cy="48" r="3" fill="#16293f"/>`:
`<path d="M53 167h237l57-25-222-5z" fill="#05172a" opacity=".6"/>
<path d="M60 42 110 21H342L292 42Z" fill="#ffe591"/><path d="M292 42 342 21v125l-50 24Z" fill="#b8790c"/>
<path d="M60 42h232v125H60z" fill="url(#y)"/><path d="M60 42h49v120H60z" fill="#172c3c"/>
<path d="M60 42 110 21h49l-50 21Z" fill="#52697c"/>
<path d="M58 157h235v14H58zM293 157l51-23v13l-51 24z" fill="#102231"/>
<g stroke="#926b19" fill="none"><path d="M177 42v115m62-115v115M110 46h180M111 153h179"/></g>
<path d="M300 52l34-14v80l-34 15Z" fill="#2c3c47"/>
<g stroke="#6b8190">${Array.from({length:16},(_,i)=>'<path d="M302 '+(56+i*4.7)+'l30-13M67 '+(93+i*3.6)+'h35"/>').join('')}</g>
<rect x="66" y="54" width="36" height="28" rx="2" fill="#45596e"/><rect x="70" y="57" width="27" height="12" fill="#84d6ee"/><circle cx="94" cy="76" r="3" fill="#fb5143"/><circle cx="74" cy="76" r="2" fill="#56dfaf"/>
<g fill="#2b3441"><path d="M115 93h4v17h-4zM181 93h4v17h-4zM243 93h4v17h-4z"/><text x="128" y="77" font-family="Arial" font-weight="900" font-size="10">AIR</text><text x="190" y="77" font-family="Arial" font-size="6" font-weight="700">COMPRESSOR</text></g>
<path d="M112 48h62m6 0h56m6 0h47" stroke="#fff4ae" stroke-width="2"/>`}
</svg>`;

const paths={
box:"M2 5h20v14H2zM5 8h8v8H5zm11 0h3m-3 4h3m-3 3h3M5 19v2m14-2v2",
area:"M2 9V3h6m8 0h6v6m0 6v6h-6m-8 0H2v-6M7 8h10v8H7z",
air:"M2 8h13a3 3 0 1 0-3-3M2 12h17a3 3 0 1 1-3 3M2 16h6a3 3 0 1 1-3 3",
gas:"M2 8h20v8H2zM5 6v12M19 6v12M9 8V5h6v3M12 5V2M9 2h6",
pin:"M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13M15 9a3 3 0 1 0-6 0 3 3 0 1 0 6 0",
edit:"m4 16 12-12 4 4L8 20l-5 1zM14 6l4 4",
tree:"M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4",
grid:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
list:"M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h5",
tech:"M3 6h5m5 0h8M3 18h10m5 0h3M8 4h5v4H8zM13 16h5v4h-5z",
moon:"M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12z",
sun:"M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
photo:"M2 7h5l2-3h6l2 3h5v13H2zM16 13a4 4 0 1 0-8 0 4 4 0 1 0 8 0",
info:"M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M12 16v-5m0-4v1"};

const states={ACTIVE:"Σε λειτουργία",IDLE:"Σε αναμονή",OUT_OF_SERVICE:"Εκτός λειτουργίας"};
async function thumbnail(file){
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>10*1024*1024)
    throw Error("Επίλεξε JPEG, PNG ή WebP έως 10 MB.");
  const bitmap=await createImageBitmap(file);
  try{
    const canvas=document.createElement("canvas");
    const scale=Math.min(1,1280/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    for(const quality of [.88,.76,.62,.48,.35]){
      const encoded=canvas.toDataURL("image/jpeg",quality).split(",")[1];
      if(encoded && encoded.length<=477864)return encoded;
    }
    throw Error("Επίλεξε μικρότερη εικόνα.");
  }finally{bitmap.close()}
}

window.openUtilityProfile=function openUtilityProfile({panel,row,item,items,systemIcon,icon,put,button,edit,request,readOnly=false}){
  const area=item.kind==="AREA";
  const linked=area?items.filter(a=>a.kind==="EQUIPMENT"&&a.area_code===item.code):[];
  const d=put(panel,"dialog","");
  d.className="up-view";
  d.setAttribute("aria-label",item.name);
  const el=(parent,style,text="",tag="div")=>{
    const n=put(parent,tag,text);n.className=style;return n;
  };
  const glyph=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>';
  const badge=(parent,svg)=>{el(parent,"up-symbol").innerHTML=svg};
  let tab=0,profile=null,pending=false,controller;
  const top=el(d,"up-top");
  const bar=el(top,"up-bar");
  const trail=el(bar,"up-trail");
  badge(trail,icon(systemIcon));
  el(trail,"","Utilities  ›  "+row.name+"  ›  "+(area?"Maintenance Areas":"Equipment"));
  const change=button(bar,"Edit",()=>{d.close();edit(item.kind,item)});
  change.hidden=readOnly;
  change.insertAdjacentHTML("afterbegin",glyph("edit"));
  button(bar,"×",()=>d.close(),"up-x").setAttribute("aria-label","Κλείσιμο");
  const hero=el(top,"up-head"),identity=el(hero,"up-id"),state=el(identity,"up-row");
  el(state,"up-code",item.code);el(state,"up-active","●  Ενεργή εγγραφή");
  el(identity,"up-name",item.name,"h2");
  const meta=el(identity,"up-meta");
  for(const [svg,text] of [[glyph("pin"),item.location_name],[icon(systemIcon),row.name],["",item.serial_number&&"SN "+item.serial_number]]){
    if(!text)continue;
    const label=el(meta,"up-row");if(svg)badge(label,svg);put(label,"span",text);
  }
  const figure=el(hero,"up-figure");
  const graphic=el(figure,"up-art");
  function paint(photo){
    graphic.replaceChildren();
    if(photo){
      const img=put(graphic,"img","");
      img.alt=item.name;img.src="data:image/jpeg;base64,"+photo;
      img.onclick=()=>{d.classList.toggle("up-large")};
      img.title="Μεγέθυνση / Σμίκρυνση";
    }else if(area&&row.code==="U-SYS-004")graphic.innerHTML=illustration(true);
    else if(!area&&/compressor|συμπιεστ/i.test([item.name,item.equipment_type].join(" ")))graphic.innerHTML=illustration(false);
    else graphic.innerHTML=icon(area?"area":systemIcon);
  }
  paint(null);
  const camera=button(figure,"",()=>editor(true),"up-camera");
  camera.innerHTML=glyph("photo");camera.title="Φωτογραφία ή σχέδιο";camera.setAttribute("aria-label",camera.title);
  camera.hidden=true;
  const tabs=el(d,"up-tabs");
  const body=el(d,"up-content");
  const footer=el(d,"up-footer");
  const status=el(footer,"up-status");status.setAttribute("role","status");
  const retry=button(footer,"Ανανέωση",load);retry.hidden=true;
  button(footer,"Close",()=>d.close());
  function card(k,name){
    const c=el(body,"up-card"),title=el(c,"up-row","","h3");
    badge(title,glyph(k));put(title,"span",name);return c;
  }
  function fields(c,values){
    const list=el(c,"up-fields","","dl");
    for(const [key,val,wide] of values){
      const entry=el(list,wide?"up-wide":"");
      put(entry,"dt",key);put(entry,"dd",val||"—");
    }
  }
  const choices=["Overview","Technical Information"];
  if(area)choices.push("Linked Equipment · "+linked.length);
  choices.forEach((name,i)=>{
    const b=button(tabs,name,()=>{tab=i;render()});
    b.insertAdjacentHTML("afterbegin",glyph(["grid","tech","box"][i]));
  });
  let orders,preventive,preventiveTab=-1,bd,bdTab=-1;
  let historyTab=-1,historyController;
  async function showHistory(){
    const ctrl=historyController=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),15000);
    const active=()=>d.open&&tab===historyTab&&historyController===ctrl;
    body.replaceChildren();
    el(body,"up-card","Φόρτωση ιστορικού…");
    try{
      const data=await request(row.code,item.code,null,ctrl.signal,{equipmentHistory:true});
      if(!active())return;
      if(data.revision!==item.revision)throw Object.assign(Error(),{status:409});
      const {production,utilities,kpi}=data;
      body.replaceChildren();
      const summary=el(body,"up-card uh-summary");
      put(summary,"strong",area?"Κοινό ιστορικό αεροφυλακίων · Production #28 · Μόνο ανάγνωση":
        "Production History · Asset #"+production.id+" · Μόνο ανάγνωση");
      const duration=m=>m==null?"—":(m>=60?Math.floor(m/60)+"h ":"")+m%60+"m";
      for(const [label,value] of [["MTBF",kpi.mtbf],["MTTR",kpi.mttr],["Down · 30 days",kpi.down]]){
        const metric=el(summary,"");
        el(metric,"up-label",label);put(metric,"b",duration(value));
      }
      const menu=el(body,"uh-menu"),list=el(body,"up-card uh-list");
      const date=new Intl.DateTimeFormat("el-GR",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Athens"});
      const groups=[["work","Εκτελέσεις"],["faults","Βλάβες"],["visits","Επισκέψεις PP"]];
      for(const [key,label] of groups){
        const entries=[...(production[key]||[]).map(x=>({...x,source:"Production"})),
          ...(utilities[key]||[]).map(x=>({...x,source:"Utilities"}))]
          .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
        const select=button(menu,label+" · "+entries.length,()=>{
          for(const b of menu.children)b.setAttribute("aria-pressed",String(b===select));
          list.replaceChildren();
          if(!entries.length)el(list,"up-label","Δεν υπάρχουν εγγραφές.");
          for(const x of entries){
            const local=x.source==="Utilities";
            const kind=key==="visits"?"PP":key==="faults"?"BD":x.kind||
              (x.breakdown_id?"BD":x.visit_id?"PP":x.scheduled_maintenance_id?"SM":x.frequency_hours?"PM":"Planned");
            const line=el(list,"uh-entry");
            line.dataset.kind=kind;
            const stamp=el(line,"");
            put(stamp,"b",x.at&&Number.isFinite(Date.parse(x.at))?date.format(new Date(x.at)):"—");
            el(stamp,local?"uh-source uh-local":"uh-source",x.source);
            const info=el(line,"");
            put(info,"strong",x.title||"—");
            const details=key==="work"?[x.section,x.unit,x.technician,x.minutes!=null&&duration(x.minutes)]:
              key==="faults"?[x.status,x.seconds!=null&&"Down "+duration(Math.round(x.seconds/60))]:
              [x.due,x.steps+" εργασίες",x.files!=null&&"Συνημμένα · "+x.files];
            el(info,"up-label",details.filter(Boolean).join(" · "));
            const ref=key==="work"?x.ref||kind+" · Task #"+(x.task_id??"—"):
              (local?"U-":"")+(key==="faults"?"BD-"+String(x.id).padStart(local?4:5,"0"):"PP-"+String(x.package_id).padStart(4,"0")+" · #"+x.id);
            el(line,"uh-ref",ref);
          }
        });
      }
      menu.firstElementChild.click();
    }catch(error){
      if(!active())return;
      body.replaceChildren();
      const issue=el(body,"up-card");
      if([404,409].includes(error.status))put(issue,"p","Η αντιστοίχιση άλλαξε. Κλείσε την καρτέλα και ανανέωσε την απογραφή.");
      else{
        put(issue,"p","Αδυναμία φόρτωσης ιστορικού.");
        button(issue,"Νέα προσπάθεια",showHistory);
      }
    }finally{clearTimeout(timer)}
  }
  function render(){
    [...tabs.children].forEach((b,i)=>b.setAttribute("aria-pressed",String(tab===i)));
    body.replaceChildren();
    historyController?.abort();
    body.classList.toggle("up-history",tab===historyTab);
    body.classList.toggle("ut-orders",tab>=choices.length&&tab!==historyTab);
    orders?.stop();
    preventive?.stop();
    bd?.stop();
    if(tab===historyTab)return showHistory();
    if(tab===bdTab)return bd.show();
    if(tab===preventiveTab)return preventive.show();
    if(tab>=choices.length)return orders.show(tab>choices.length);
    if(tab===0){
      const c=card(area?"area":"list",area?"Περιοχή συντήρησης":"Στοιχεία εξοπλισμού");
      if(historyTab>=0)button(c,"Σύνδεση Production · Unified History →",()=>{tab=historyTab;render()},"up-link");
      fields(c,area?[
        ["Τοποθεσία",item.location_name],["Συνδεδεμένα μηχανήματα",String(linked.length)],
        ["Όρια περιοχής",item.bounds,true],["Περιγραφή",item.description,true]
      ]:[
        ["Κατασκευαστής",item.maker],["Model",item.model],["Τύπος εξοπλισμού",item.equipment_type],
        ["Serial Number",item.serial_number],["Περιγραφή",item.description,true]
      ]);
    }else if(tab===1){
      const c=card("tech","Τεχνικές πληροφορίες");
      const data=area?[["Σύστημα",row.name],["Κωδικός περιοχής",item.code],["Όρια περιοχής",item.bounds,true]]:
        [["Τύπος εξοπλισμού",item.equipment_type],["Περιοχή συντήρησης",item.area_name||"Χωρίς σύνδεση"]];
      if(profile){
        if(!area)data.push(["Ημερομηνία εγκατάστασης",profile.installed?.split("-").reverse().join("/")],
          ["Κατάσταση λειτουργίας",states[profile.state]]);
        data.push(["Τεχνικά χαρακτηριστικά",profile.specs,true]);
      }else if(!area)data.push(["Κατασκευαστής",item.maker],["Model",item.model]);
      fields(c,data);
      if(profile&&!readOnly)button(c,"Edit Technical Information",()=>editor(false),"up-technical");
    }else{
      const c=card("box","Συνδεδεμένα μηχανήματα");
      if(!linked.length)el(c,"up-empty","Δεν έχει συνδεθεί ενεργό μηχάνημα με τη συγκεκριμένη περιοχή.");
      for(const child of linked){
        button(c,[child.code,child.name,child.serial_number&&"SN "+child.serial_number,"→"].filter(Boolean).join(" · "),()=>{
          d.close();openUtilityProfile({panel,row,item:child,items,systemIcon,icon,put,button,edit,request,readOnly});
        },"up-link");
      }
    }
    const tree=el(card("tree","Θέση στο σύστημα"),"up-tree");
    const chain=[[icon(systemIcon),"System · "+row.code,row.name],[glyph("pin"),"Location",item.location_name]];
    if(!area&&item.area_code)chain.push([glyph("area"),"Area · "+item.area_code,item.area_name]);
    chain.push([glyph(area?"area":"box"),(area?"Maintenance Area":"Equipment")+" · "+item.code,item.name]);
    for(const [svg,key,value] of chain){
      const line=el(tree,"up-row");badge(line,svg);
      const text=el(line,"");el(text,"up-label",key);put(text,"b",value);
    }
  }
  async function load(){
    if(!request){status.textContent="Απογραφή Utilities";return}
    retry.hidden=true;
    status.textContent="Φόρτωση τεχνικών στοιχείων…";
    controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const data=await request(row.code,item.code,null,controller.signal);
      if(!d.open)return;
      if(data.revision!==item.revision){
        status.textContent="Η εγγραφή άλλαξε. Κλείσε την καρτέλα και ανανέωσε την απογραφή.";
        change.disabled=true;return;
      }
      profile=data;
      if(profile.planned && window.utilityPlanned && !orders){
        orders=window.utilityPlanned({d,body,row,item,put,button,request,readOnly,
          select(history){tab=choices.length+Number(history);render()}});
        for(const [i,title] of ["Planned Tasks",profile.preventive?"Planned History":"History"].entries()){
          button(tabs,title,()=>{tab=choices.length+i;render()});
        }
      }
      if(profile.preventive && window.utilityPreventive && !preventive){
        preventiveTab=tabs.children.length;
        preventive=window.utilityPreventive({d,body,row,item,put,button,request,readOnly});
        button(tabs,"Preventive",()=>{tab=preventiveTab;render()});
      }
      if(profile.breakdowns && window.utilityBreakdowns && !bd){
        bdTab=tabs.children.length;
        bd=window.utilityBreakdowns({d,body,row,item,put,button,request,readOnly});
        button(tabs,"Breakdowns",()=>{tab=bdTab;render()});
      }
      if(profile.equipmentHistory&&historyTab<0){
        historyTab=tabs.children.length;
        button(tabs,"Unified History",()=>{tab=historyTab;render()});
      }
      paint(profile.photo);camera.hidden=readOnly;render();status.textContent=readOnly?"Μόνο ανάγνωση · Επεξεργασία από το System View":"Απογραφή Utilities";
    }catch{
      status.textContent="Δεν φορτώθηκαν τα πρόσθετα τεχνικά στοιχεία.";retry.hidden=false;
    }finally{clearTimeout(timer)}
  }

  function editor(isPhoto){
    const modal=el(d,"ut-editor um-dialog up-editor","","dialog");
    const title=isPhoto?"Φωτογραφία ή σχέδιο":"Τεχνικά στοιχεία";
    modal.setAttribute("aria-label",title);
    const head=put(modal,"header","");
    put(head,"h2",title);
    const form=put(modal,"form","");
    put(form,"b",item.code+" · "+item.name);
    const data={revision:item.revision,version:profile.version,installed:profile.installed,state:profile.state,specs:profile.specs||""};
    const error=el(form,"ut-error");error.setAttribute("role","alert");
    const foot=put(form,"footer","");
    button(foot,"Ακύρωση",()=>modal.close());
    const submit=el(foot,"ut-primary","Αποθήκευση","button");submit.type="submit";
    function field(label,tag,key){
      const wrap=put(form,"label",label);error.before(wrap);
      const input=put(wrap,tag,"");input.name=key;return input;
    }
    if(isPhoto){
      const file=field("JPEG, PNG ή WebP έως 10 MB","input","photo");
      file.type="file";file.accept="image/jpeg,image/png,image/webp";
      const preview=el(form,"up-preview","","img");error.before(preview);
      preview.alt="Προεπισκόπηση";preview.hidden=!profile.photo;
      if(profile.photo)preview.src="data:image/jpeg;base64,"+profile.photo;
      const note=el(form,"ut-hint","Αποθηκεύεται συμπιεσμένο JPEG έως 1280 px και 350 KiB. Η αλλαγή αντικαθιστά την προηγούμενη εικόνα.");
      error.before(note);submit.disabled=true;
      file.onchange=async()=>{
        submit.disabled=true;error.textContent="";delete data.photo;
        if(!file.files.length)return;
        file.disabled=true;
        try{
          data.photo=await thumbnail(file.files[0]);
          preview.src="data:image/jpeg;base64,"+data.photo;
          preview.hidden=false;submit.disabled=false;
        }catch(e){error.textContent=e.name==="Error"?e.message:"Αδυναμία ανάγνωσης εικόνας."}
        finally{file.disabled=false}
      };
    }else{
      if(!area){
        const date=field("Ημερομηνία εγκατάστασης","input","installed");
        date.type="date";date.min="1000-01-01";date.max="9999-12-31";date.value=data.installed||"";
        const state=field("Κατάσταση λειτουργίας","select","state");
        state.add(new Option("Δεν έχει οριστεί",""));
        for(const [key,name] of Object.entries(states))state.add(new Option(name,key));
        state.value=data.state||"";
      }
      const spec=field("Τεχνικά χαρακτηριστικά","textarea","specs");
      spec.rows=5;spec.maxLength=4000;spec.value=data.specs;
    }
    modal.oncancel=e=>{if(pending)e.preventDefault()};
    modal.onclose=()=>modal.remove();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(pending||submit.disabled)return;
      if(!isPhoto){
        const fields=new FormData(form);
        data.installed=fields.get("installed")||null;
        data.state=fields.get("state")||null;
        data.specs=fields.get("specs").trim();
      }
      pending=true;form.inert=true;error.textContent="Αποθήκευση…";
      try{
        const result=await request(row.code,item.code,data,AbortSignal.timeout(15000));
        if(!d.open)return;
        if(result.code!==item.code||result.version!==profile.version+1)throw Error();
        Object.assign(profile,data,{version:result.version});
        paint(profile.photo);render();modal.close();
        status.textContent="Η αλλαγή αποθηκεύτηκε.";
      }catch(err){
        error.textContent=err.status===409?"Η εγγραφή άλλαξε. Κλείσε την καρτέλα και ανανέωσε την απογραφή.":
          err.status===400?"Έλεγξε τα στοιχεία.":"Η αποθήκευση δεν επιβεβαιώθηκε. Κλείσε και άνοιξε ξανά την καρτέλα.";
        submit.disabled=err.status!==400;
      }finally{pending=false;form.inert=false}
    };
    modal.showModal();
  }
  d.onclose=()=>{controller?.abort();historyController?.abort();orders?.stop();preventive?.stop();bd?.stop();d.remove()};
  render();d.showModal();load();
};
})();
