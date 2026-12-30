window.renderUtilityMatrix=function(parent,locations,systems,registry,put,button,select){
  const scroll=put(parent,"div","");
  scroll.className="um-scroll";
  const table=put(scroll,"table","");
  const head=table.createTHead().insertRow();
  put(head,"th","Τοποθεσία");
  for(const s of systems)put(head,"th",s.name);
  const body=table.createTBody();
  for(const l of locations){
    const tr=body.insertRow();
    put(tr,"th",l.name);
    for(const s of systems){
      const yes=Object.hasOwn(registry.systems[s.code].links,l.code);
      const b=button(tr.insertCell(),yes?"✓":"—",()=>{
        select(s,l);
      },yes?"um-yes":"");
      b.setAttribute("aria-label",l.name+" · "+s.name+(yes?" · Εγκεκριμένη":" · Χωρίς σύνδεση"));
    }
  }
};

// Opt-in extension of System View. Only available when the server supplies the approved registry.
window.createUtilityMapping = function createUtilityMapping({
  panel,detail,row,systems,registry,icon,put,showSystem,tab,notice,setTab,selectKind,getItems,getArchive,refresh,save,profileRequest,systemIcon
}) {
  const find=s=>detail.querySelector(s);
  const {locations}=registry;
  const {links,history}=registry.systems[row.code];
  const draft=new Set(Object.keys(links));
  const inventory=find(".ut-inventory"), tabs=find(".ut-kinds");
  const [equipment,area]=tabs.querySelectorAll("button");
  const originals=[find(".ut-tools"),find(".ut-message"),find(".ut-results")];
  const approved=code=>Object.hasOwn(links,code);
  const diff=()=>locations.filter(l=>draft.has(l.code)!==approved(l.code));
  let pending=false, ready=!registry.inventory&&!row.equipment_count&&!row.area_count, loadError=false;
  function button(parent,label,click,style=""){
    const b=put(parent,"button",label);
    b.type="button";b.onclick=click;b.className=style;
    return b;
  }
  function block(parent,style){
    const node=put(parent,"div","");node.className=style;return node;
  }
  function leave(){
    return !pending && (!diff().length || confirm("Να απορριφθούν οι μη αποθηκευμένες αλλαγές;"));
  }
  function dialog(title,wide=false){
    const d=put(panel,"dialog","");
    d.className="ut-editor um-dialog"+(wide?" um-wide":"");
    d.setAttribute("aria-label",title);
    const head=put(d,"header","");
    const cell=block(head,"");
    put(cell,"small",row.code+" · "+row.name);
    put(cell,"h2",title);
    button(head,"×",()=>d.close()).setAttribute("aria-label","Κλείσιμο");
    d.oncancel=e=>{if(pending)e.preventDefault()};
    d.onclose=()=>d.remove();
    return d;
  }
  const matrix=button(find("nav"),"▦  Matrix",()=>{
    if(!leave())return;
    if(diff().length)reset();
    const d=dialog("Systems × Locations",true);
    window.renderUtilityMatrix(d,locations,systems,registry,put,button,(s,l)=>{
      d.close();
      showSystem(s,l.code);
    });
    put(d,"footer",locations.length?"✓ Εγκεκριμένη σύνδεση · Επίλεξε κελί για διαχείριση στο αντίστοιχο σύστημα.":"Πρόσθεσε πρώτα μια τοποθεσία.");
    d.showModal();
  },"um-matrix");
  find("nav").prepend(matrix);
  const locTab=button(tabs,"Locations · "+Object.keys(links).length,()=>choose("LOCATIONS"));
  tabs.prepend(locTab);
  let packages;
  const packageTab=registry.systemPP?button(tabs,"System PP",()=>choose("SYSTEM_PP")):null;
  const historyTab=button(tabs,"History",()=>choose("HISTORY"));
  const archiveTab=registry.inventory?button(tabs,"Archive",()=>choose("ARCHIVE")):null;
  equipment.onclick=()=>choose("EQUIPMENT");
  area.onclick=()=>choose("AREA");
  const tools=block(inventory,"um-tools");
  tabs.after(tools);
  const copy=block(tools,"um-caption");
  const add=button(tools,"",()=>edit(tab==="LOCATIONS"?"LOCATION":tab),"ut-primary um-add");
  button(tools,"↻",()=>{if(leave()){reset();refresh()}}).setAttribute("aria-label","Ανανέωση συσχετίσεων");
  const status=block(inventory,"um-status");tools.after(status);
  status.setAttribute("role","status");
  const content=block(inventory,"um-content");
  const actions=block(inventory,"um-actions");
  const summary=block(actions,"");
  const cancel=button(actions,"Ακύρωση",reset);
  const commit=button(actions,"Αποθήκευση",()=>persist({op:"LINKS",locations:[...draft],previous:Object.keys(links)}),"ut-primary");
  function reset(){
    draft.clear();
    for(const code of Object.keys(links))draft.add(code);
    if(tab==="LOCATIONS")renderLinks();
  }
  function renderLinks(){
    content.replaceChildren();
    const changes=diff();
    summary.textContent=changes.length?"Προς αποθήκευση  "+changes.map(l=>(draft.has(l.code)?"+ ":"− ")+l.name).join(" · "):
      "Εγκεκριμένες τοποθεσίες  "+draft.size+" / "+locations.length;
    cancel.disabled=commit.disabled=!changes.length;
    add.disabled=!!changes.length;
    if(!locations.length)put(content,"div","Δημιούργησε μια κοινή τοποθεσία και μετά επίλεξε Σύνδεση.").className="ut-message";
    for(const l of locations){
      const counts=links[l.code], linked=draft.has(l.code), changed=linked!==approved(l.code);
      const line=block(content,"um-row"+(changed?" um-changed":""));
      line.dataset.site=l.code;
      const name=block(line,"um-place");
      put(name,"b",l.name);
      put(name,"div",l.code+(counts?" · Equipment "+counts.equipment+" / Areas "+counts.areas:""));
      if(l.description)put(name,"div",l.description);
      put(line,"span",changed?(linked?"Προς σύνδεση":"Προς αφαίρεση"):linked?"✓ Εγκεκριμένη":"Χωρίς σύνδεση").className=
        "um-chip "+(changed?"um-pending":linked?"um-yes":"");
      if(counts?.equipment||counts?.areas){
        const locked=put(line,"span","Σε χρήση");locked.className="um-locked";
        locked.insertAdjacentHTML("afterbegin",'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/></svg>');
      }else{
        button(line,changed?"Αναίρεση":linked?"Αποσύνδεση":"＋ Σύνδεση",()=>{
          if(linked)draft.delete(l.code);else draft.add(l.code);
          status.textContent="";
          renderLinks();
          content.querySelectorAll(".um-row")[locations.indexOf(l)].querySelector("button").focus({preventScroll:true});
        },"um-toggle");
      }
      const editLocation=button(line,"Edit",()=>edit("LOCATION",l));
      editLocation.disabled=!!changes.length;
      editLocation.setAttribute("aria-label","Edit Location · "+l.name);
    }
  }
  function choose(kind,initial=false){
    if(!initial && (kind===tab||!leave()))return;
    if(!initial)reset();
    tab=kind;setTab(tab);
    status.textContent=initial?notice:"";
    const assets=tab==="EQUIPMENT"||tab==="AREA";
    const loc=tab==="LOCATIONS";
    for(const n of originals)n.hidden=!assets;
    content.hidden=assets;actions.hidden=!loc;add.hidden=!assets&&!loc;
    archiveTab?.setAttribute("aria-pressed",String(tab==="ARCHIVE"));
    packages?.stop();packages=null;
    packageTab?.setAttribute("aria-pressed",String(tab==="SYSTEM_PP"));
    content.replaceChildren();
    if(assets)selectKind(tab);
    for(const [b,key] of [[locTab,"LOCATIONS"],[equipment,"EQUIPMENT"],[area,"AREA"],[historyTab,"HISTORY"]])
      b.setAttribute("aria-pressed",String(tab===key));
    if(tab==="SYSTEM_PP"){
      copy.textContent="Προληπτικά πακέτα συστήματος · Μία επίσκεψη για πολλές περιοχές";
      packages=window.utilityPreventive({d:panel,body:content,row,put,button,request:profileRequest,readOnly:false,
        item:{code:row.code,name:row.name,location_name:"System PP",revision:row.revision}});
      packages.show();
    }else if(loc){
      copy.textContent="Συσχετίσεις τοποθεσιών · Οι συνδέσεις σε χρήση παραμένουν κλειδωμένες.";
      add.textContent="＋ New Location";renderLinks();
    }else if(assets){
      copy.textContent=Object.keys(links).length?"Καταχώριση σε εγκεκριμένες τοποθεσίες":"Έγκρινε πρώτα μια τοποθεσία από το Locations.";
      add.disabled=!ready||!Object.keys(links).length;
      add.textContent=tab==="AREA"?"＋ New Area":"＋ New Equipment";
    }else if(tab==="ARCHIVE"){
      renderArchive();
    }else{
      copy.textContent="Συνδέσεις και απογραφή · 50 τελευταίες αλλαγές";
      if(!history.length)put(content,"div","Δεν υπάρχουν αλλαγές.").className="ut-message";
      for(const event of history){
        const line=block(content,"um-row");
        const title=event.entity_type==="system_locations"?(event.action==="ARCHIVE"?"Αποσύνδεση":"Σύνδεση"):
          event.action+" · "+event.asset_name;
        put(line,"b",title+" · "+event.location_name);
        put(line,"span",new Date(event.occurred_at).toLocaleString("el-GR")+" · "+event.actor_ref);
      }
    }
  }
  function renderArchive(){
    content.replaceChildren();
    copy.textContent="Αρχειοθετημένα μηχανήματα και περιοχές συντήρησης";
    if(!ready||!getArchive().length){
      put(content,"div",loadError?"Η φόρτωση απέτυχε. Δοκίμασε ανανέωση.":ready?
        "Δεν υπάρχουν αρχειοθετημένες εγγραφές.":"Φόρτωση…").className="ut-message";
      return;
    }
    for(const item of getArchive()){
      const line=block(content,"um-row");
      const info=block(line,"um-place");
      put(info,"b",item.name);
      put(info,"div",[item.code,item.location_name,item.area_name,new Date(item.archived_at).toLocaleDateString("el-GR")].filter(Boolean).join(" · "));
      if(!approved(item.location_code))put(line,"span","Έγκρινε ξανά την τοποθεσία στο Locations.");
      else if(item.parent_archived)put(line,"span","Επανάφερε πρώτα την περιοχή συντήρησης.");
      else button(line,"Restore",()=>changeState(item,true));
    }
  }
  function changeState(item,restore){
    const d=dialog(restore?"Restore":"Archive");
    const form=put(d,"form","");
    put(form,"b",[item.code,item.name,item.location_name].join(" · "));
    put(form,"div",restore?"Η εγγραφή θα επιστρέψει στην ενεργή απογραφή.":"Η εγγραφή θα μεταφερθεί στο Archive. Το ιστορικό της διατηρείται.").className="ut-hint";
    const error=block(form,"ut-error");error.setAttribute("role","alert");
    const footer=put(form,"footer","");
    button(footer,"Ακύρωση",()=>d.close());
    const submit=put(footer,"button",restore?"Επαναφορά":"Αρχειοθέτηση");
    submit.type="submit";submit.className="ut-primary";
    form.onsubmit=e=>{
      e.preventDefault();
      persist({op:restore?"RESTORE":"ARCHIVE",code:item.code,revision:item.revision},d,error);
    };
    d.showModal();
  }
  async function persist(data,d,error){
    if(pending)return;
    pending=true;
    const root=d||detail;
    root.inert=true;
    const message=error||status;
    message.textContent="Αποθήκευση…";
    try{
      await save(data);
      d?.close();
    }catch(e){
      const errors={
        duplicate:"Η ονομασία χρησιμοποιείται ήδη.",serial:"Ο σειριακός αριθμός χρησιμοποιείται ήδη.",
        stale:"Η απογραφή άλλαξε. Κάνε ανανέωση πριν συνεχίσεις.",
        in_use:"Η σύνδεση χρησιμοποιείται. Κάνε ανανέωση.",
        planned:"Υπάρχουν ανοιχτές Planned Tasks. Η εγγραφή δεν αρχειοθετήθηκε.",
        breakdown:"Υπάρχει ενεργή βλάβη. Δεν επιτρέπεται μετακίνηση ή αρχειοθέτηση.",
        visit:"Υπάρχει επίσκεψη σε εξέλιξη. Δεν επιτρέπεται μετακίνηση ή αρχειοθέτηση.",
        children:"Η περιοχή έχει ενεργά μηχανήματα.",
        parent:"Επανάφερε πρώτα την περιοχή συντήρησης.",
        linked:"Η περιοχή συνδέεται με ενεργά ή αρχειοθετημένα μηχανήματα και δεν μπορεί να μετακινηθεί.",
        unapproved:"Μη εγκεκριμένη τοποθεσία ή περιοχή. Κάνε ανανέωση."
      };
      message.textContent=errors[e.reason]||([401,403].includes(e.status)?"Χρειάζεται νέα σύνδεση Admin.":
        e.status===400?"Έλεγξε τα στοιχεία.":"Η αποθήκευση δεν επιβεβαιώθηκε. Κάνε ανανέωση πριν δοκιμάσεις ξανά.");
      if(!d)message.scrollIntoView({block:"nearest"});
      if(!e.status||e.status>=500){
        (d?.querySelector("[type=submit]")||commit).disabled=true;
      }
    }finally{root.inert=false;pending=false}
  }
  function edit(op,old){
    const loc=op==="LOCATION", machine=op==="EQUIPMENT";
    const d=dialog((old?"Edit ":"New ")+(loc?"Location":machine?"Equipment":"Area"));
    const form=put(d,"form","");
    const fields={};
    function field(key,label,type="input",required=false,value=""){
      const wrap=put(form,"label",label+(required?" *":""));
      const input=put(wrap,type,"");
      input.name=key;input.required=required;input.value=value;
      if(type!=="select")input.maxLength=type==="textarea"?2000:160;
      fields[key]=input;
      return input;
    }
    if(loc){
      put(form,"div",old?"Η αλλαγή ισχύει σε όλα τα συστήματα αυτής της τοποθεσίας.":"Η τοποθεσία θα είναι κοινή για όλα τα συστήματα. Η σύνδεση εγκρίνεται ξεχωριστά.").className="ut-hint";
    }else{
      if(old)put(form,"b",old.code);
      const select=field("location","Εγκεκριμένη τοποθεσία","select",true);
      select.add(new Option("Επιλογή τοποθεσίας",""));
      for(const l of locations.filter(l=>approved(l.code)))select.add(new Option(l.name,l.code));
      if(old)select.value=old.location_code;
    }
    field("name","Ονομασία","input",true,old?.name);
    if(machine){
      field("equipmentType","Τύπος εξοπλισμού","input",true,old?.equipment_type);
      field("maker","Κατασκευαστής","input",false,old?.maker||"");
      field("model","Model","input",false,old?.model||"");
      field("serial","Serial Number","input",false,old?.serial_number||"");
      const parent=field("area","Περιοχή συντήρησης","select");
      fields.location.onchange=()=>{
        parent.replaceChildren(new Option("Χωρίς περιοχή",""));
        for(const a of getItems().filter(a=>a.kind==="AREA" && a.location_code===fields.location.value))
          parent.add(new Option(a.name,a.code));
      };
      fields.location.onchange();
      parent.value=old?.area_code||"";
    }else if(!loc)field("bounds","Όρια περιοχής","textarea",true,old?.bounds);
    field("description","Περιγραφή","textarea",false,old?.description||"");
    const error=block(form,"ut-error");error.setAttribute("role","alert");
    const footer=put(form,"footer","");
    button(footer,"Ακύρωση",()=>d.close());
    const submit=put(footer,"button","Αποθήκευση");submit.type="submit";submit.className="ut-primary";
    form.onsubmit=e=>{
      e.preventDefault();
      const data={op};
      for(const [key,input] of Object.entries(fields)){
        const value=input.value.trim();
        if(input.required&&!value){input.focus();error.textContent="Συμπλήρωσε όλα τα υποχρεωτικά πεδία.";return}
        if(value)data[key]=value;
      }
      if(old&&loc)Object.assign(data,{code:old.code,oldName:old.name,oldDescription:old.description});
      else if(old)Object.assign(data,{op:"EDIT",code:old.code,revision:old.revision});
      persist(data,d,error);
    };
    d.showModal();
  }
  function openProfile(item){
    window.openUtilityProfile({panel,row,item,items:getItems(),systemIcon,icon,put,button,edit,
      request:registry.profiles?profileRequest:null});
  }
  choose(tab,true);
  return {
    leave,openProfile,
    loaded(){
      ready=true;
      if(tab==="EQUIPMENT"||tab==="AREA")add.disabled=!Object.keys(links).length;
      if(archiveTab)archiveTab.textContent="Archive · "+getArchive().length;
      if(tab==="ARCHIVE")renderArchive();
    },
    failed(){loadError=true;if(tab==="ARCHIVE")renderArchive()},
    actions(cell,item){
      const bar=block(cell,"um-buttons");
      if(window.openUtilityProfile){
        cell.closest("table").classList.add("up-enabled");
        button(bar,"View",()=>openProfile(item),"up-open");
      }
      button(bar,"Edit",()=>edit(item.kind,item));
      const archive=button(bar,"Archive",()=>changeState(item,false));
      if(item.in_use){
        archive.disabled=true;
        put(cell,"small","Υπάρχουν ενεργά μηχανήματα.");
      }
    }
  };
};
