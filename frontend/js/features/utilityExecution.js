// Utilities dates always refer to the plant, regardless of the browser timezone.
window.utilityExecutionTime=function(form,technician=false){
  const formatter=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Athens",dateStyle:"short",timeStyle:"short"});
  const local=ms=>formatter.format(ms).replace(" ","T");
  const box=document.createElement("div"),label=document.createElement("label");
  const input=document.createElement("input"),now=document.createElement("button");
  box.className="ut-execution-time";
  label.textContent="Εκτέλεση · ώρα Ελλάδας"+(technician?" · έως 7 ημέρες πίσω":"");
  input.type="datetime-local";input.required=true;
  now.type="button";now.textContent="Τώρα";
  let automatic=true;
  const reset=()=>{
    automatic=true;
    input.value=local(Date.now());
    now.textContent="✓ Τώρα";
  };
  input.oninput=()=>{automatic=false;now.textContent="Τώρα"};
  now.onclick=reset;
  reset();
  label.append(input);box.append(label,now);form.append(box);
  return (payload,error)=>{
    delete payload.executedAt;
    if(automatic)return true; // Let the database timestamp the actual submit.
    const wall=Date.parse(input.value+"Z");
    const candidates=[2,3].map(offset=>wall-offset*3600000)
      .filter(ms=>Number.isFinite(ms)&&local(ms)===input.value);
    if(candidates.length!==1){
      error.textContent="Η ώρα είναι ασαφής ή δεν υπάρχει λόγω αλλαγής ώρας. Επίλεξε άλλη ώρα.";
      return false;
    }
    const at=candidates[0],current=Date.now();
    if(at>current||input.value<"1900-01-01"||(technician&&at<current-7*86400000)){
      error.textContent=technician?"Επίλεξε ώρα μέσα στις τελευταίες 7 ημέρες.":"Επίλεξε έγκυρη ώρα μέχρι τώρα.";
      return false;
    }
    payload.executedAt=new Date(at).toISOString();
    return true;
  };
};

// One confirmation for one visit. A checked row represents one execution.
window.openPackageBulk=function({parent,title,steps,people,save,after,production=false}){
  if(!parent.open||parent.querySelector(".pp-bulk"))return;
  const add=(host,tag,text="")=>{
    const el=document.createElement(tag);el.textContent=text;host.append(el);return el;
  };
  const dialog=add(parent,"dialog");dialog.className="pp-bulk";dialog.id="pp-bulk-dialog";
  dialog.setAttribute("aria-label","Bulk Done · "+title);
  const form=add(dialog,"form");
  const head=add(form,"div");head.className="pp-bulk-head";
  add(head,"span","PREVENTIVE PACKAGE   /   BULK DONE");
  add(head,"h3",title);
  const back=add(head,"button","×");back.type="button";back.setAttribute("aria-label","Κλείσιμο");back.onclick=()=>dialog.close();
  const hint=add(form,"small",production?"Με την τελευταία εργασία ισχύει η αυτόματη μετάβαση του Production στον επόμενο κύκλο.":
    "Η επίσκεψη παραμένει ανοιχτή για έλεγχο και κλείσιμο.");
  hint.className="pp-bulk-hint";
  const all=add(form,"button","Επιλογή όλων");all.type="button";
  const list=add(form,"div");list.className="pp-bulk-list";
  const rows=steps.map(step=>{
    const line=add(list,"div"),label=add(line,"label");
    const check=add(label,"input");check.type="checkbox";
    const text=add(label,"span",step.title);
    const badge=step.detail?.match(/^(SAFETY|QUALITY)(?: · |$)/);
    if(badge)add(text,"b",badge[1]).className="pp-"+badge[1];
    const detail=badge?step.detail.slice(badge[0].length):step.detail;
    if(detail)add(text,"small",detail);
    const minutes=add(line,"input");minutes.type="number";minutes.min=1;minutes.max=9999;
    minutes.required=true;minutes.value=step.minutes||"";minutes.disabled=true;
    minutes.setAttribute("aria-label","Πραγματικά λεπτά · "+step.title);
    add(line,"span","min");
    return {step,check,minutes};
  });
  const sum=add(form,"strong");sum.setAttribute("aria-live","polite");
  let person;
  if(people){
    person=add(add(form,"label","Εκτέλεση από"),"select");person.required=true;
    person.add(new Option("Επίλεξε τεχνικό ή συνεργείο",""));
    for(const t of people)person.add(new Option(t.name+" · #"+t.id,t.id));
  }else add(form,"small","Μόνο οι δικές μου αναθέσεις");
  const time=window.utilityExecutionTime(form,!people);
  const error=add(form,"div");error.setAttribute("role","alert");
  const foot=add(form,"footer"),cancel=add(foot,"button","Ακύρωση"),submit=add(foot,"button","✓ Bulk Done");
  cancel.type="button";cancel.onclick=()=>dialog.close();submit.type="submit";
  const selected=()=>rows.filter(r=>r.check.checked);
  function update(){
    for(const r of rows)r.minutes.disabled=!r.check.checked;
    const picked=selected();
    all.textContent=picked.length===rows.length?"Αποεπιλογή όλων":"Επιλογή όλων";
    sum.textContent=picked.length+" / "+rows.length+" εργασίες · Πραγματικός χρόνος "+picked.reduce((n,r)=>n+Number(r.minutes.value),0)+" min";
    submit.disabled=!picked.length;
  }
  all.onclick=()=>{const on=selected().length!==rows.length;for(const r of rows)r.check.checked=on;update()};
  form.oninput=update;update();
  let busy=false;
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  const close=()=>dialog.close();
  parent.addEventListener("close",close,{once:true});
  dialog.onclose=()=>{parent.removeEventListener("close",close);dialog.remove()};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy||!parent.open||!selected().length)return;
    const payload={steps:selected().map(r=>({index:r.step.index,actual:Number(r.minutes.value)}))};
    if(person)payload.person=Number(person.value);
    if(!time(payload,error)||!confirm(sum.textContent+"\nΕπιβεβαιώνεις την εκτέλεση;"))return;
    busy=true;form.inert=true;error.textContent="Αποθήκευση…";
    try{await save(payload)}
    catch(err){
      form.inert=false;busy=false;
      error.textContent=err.reason==="executionDate"?"Έλεγξε την ώρα εκτέλεσης και τον προηγούμενο κύκλο.":
        "Η αποθήκευση δεν επιβεβαιώθηκε. Κλείσε το παράθυρο και ανανέωσε την επίσκεψη πριν ξαναδοκιμάσεις.";
      return;
    }
    dialog.close();if(parent.open)after();
  };
  dialog.showModal();
};
