// Utilities only. Reuse the profile's authenticated client and text-only DOM helpers.
window.utilityBreakdowns=function({d,body,row,item,put,button,request,readOnly}){
  let controller,page=0,section="active";
  const sections=["active","history","deleted"];
  const stop=()=>controller?.abort();
  const code=b=>"U-BD-"+String(b.number).padStart(4,"0");
  const names={CREATE:"New Breakdown",START:"Start",ASSIGN:"＋ Restoration Task",DONE:"✓ Done",
    RESTORE:"Restore",CLOSE:"Close BD",VERIFY:"Verify Downtime",REOPEN:"Reopen",
    DELETE_BD:"Delete BD",RECOVER_BD:"Recover BD",DELETE_TASK:"Delete Task",RECOVER_TASK:"Recover Task"};
  const types={DOWN:item.kind==="AREA"?"Μη διαθέσιμη περιοχή":"Εκτός λειτουργίας",SUPPLY:"Διακοπή παροχής",LINE:"Στάση γραμμής"};
  const stamp=t=>new Date(t).toLocaleString("el-GR",{dateStyle:"short",timeStyle:"medium"});
  const local=t=>{
    const dt=new Date(t);
    return new Date(+dt-dt.getTimezoneOffset()*60000).toISOString().slice(0,23);
  };
  const iso=value=>new Date(value).toISOString();
  const box=(parent,cls,text="",tag="div")=>{
    const n=put(parent,tag,text);n.className="ub-"+cls;return n;
  };
  const totals=b=>{
    const t=b.totals;
    const min=n=>Number(n.toFixed(2))+" min";
    return t?[types.DOWN+" "+min(t.down),"Παροχή "+min(t.supply),"Γραμμές χωρίς επικάλυψη "+min(t.unique),
      "Άθροισμα ανά γραμμή "+min(t.lineMinutes)].join("  ·  "):"Επίπτωση υπό αξιολόγηση";
  };
  function details(host,b){
    put(host,"p",b.target_label);
    if(b.description)put(host,"p",b.description);
    for(const t of b.tasks){
      if(t.deleted)continue;
      put(host,"p",t.title+" · "+t.name+(t.done?" · "+t.done.minutes+" min · "+stamp(t.done.at)+" · "+t.done.note:" · Εκκρεμεί"));
    }
    for(const e of b.episodes){
      put(host,"b",stamp(e.start)+" → "+stamp(e.end)+" · "+e.restore.note);
      if(!e.impact.length)put(host,"p","Επιβεβαιωμένη μηδενική επίπτωση");
      for(const i of e.impact)put(host,"p",types[i.kind]+" "+(i.line||"")+" · "+stamp(i.start)+" → "+stamp(i.end));
      if(e.reopen)put(host,"p","Reopen · "+stamp(e.reopen.at)+" · "+e.reopen.note);
    }
    if(b.closed_at)put(host,"p","Κλείσιμο · "+stamp(b.closed_at));
    const v=b.verification;
    if(v)put(host,"p","Verified · "+v.actor+" · "+stamp(v.at)+" · "+v.note);
  }
  function print(b,parent){
    const w=window.open("","_blank");
    if(!w)return put(parent,"p","Επίτρεψε τα αναδυόμενα παράθυρα για εκτύπωση.");
    w.opener=null;
    w.document.title="astir-cmms_"+code(b)+"Report";
    const host=w.document.body;
    host.style.cssText="font:14px/1.5 Segoe UI,sans-serif;color:#142d46;overflow-wrap:anywhere;white-space:pre-wrap;margin:30px";
    put(host,"b","ASTIR CMMS  /  UTILITIES  ·  "+code(b)+"  ·  "+b.state);
    put(host,"h2",b.title);
    put(host,"p",stamp(b.started_at)+" · "+totals(b));
    details(host,b);
    w.onafterprint=()=>w.close();w.print();
  }
  function editor(data,op,b,index){
    const m=put(d,"dialog","");
    m.className="ut-editor um-dialog up-editor ub-dialog";
    m.onclose=()=>m.remove();
    put(put(m,"header",""),"h2",names[op]);
    const form=put(m,"form","");
    put(form,"b",b?code(b)+" · "+b.title:[row.name,item.location_name,item.code,item.name].join(" › "));
    const field=(label,name,type="text",value="",parent=form)=>{
      const el=put(put(parent,"label",label),["textarea","select"].includes(type)?type:"input","");
      if(el.tagName==="INPUT")el.type=type;
      if(type==="datetime-local")el.step="any";
      if(type==="text"||type==="textarea")el.maxLength=type==="text"?120:1000;
      el.name=name;el.required=true;el.value=value;
      return el;
    };
    const impacts=[];
    const change=op.startsWith("DELETE_")||op.startsWith("RECOVER_");
    if(change){
      if(op.endsWith("_TASK")){
        const t=b.tasks[index];
        put(form,"p","#"+(index+1)+" · "+t.title+" · "+t.name);
        put(form,"small","Η αλλαγή αφορά μόνο αυτή την εργασία. Οι χρόνοι βλάβης παραμένουν ίδιοι.");
      }else{
        put(form,"p",b.target_label);
        put(form,"small",op==="DELETE_BD"?
          "Η βλάβη, οι εργασίες και οι χρόνοι της θα μεταφερθούν στο Deleted. Το ιστορικό ελέγχου διατηρείται.":
          "Η βλάβη θα επιστρέψει στην κατάσταση "+b.state+". Οι χωριστά διαγραμμένες εργασίες παραμένουν διαγραμμένες.");
      }
      field("Αιτιολογία","note","textarea");
      const confirm=field("Για επιβεβαίωση πληκτρολόγησε "+code(b),"confirm");
      confirm.pattern=code(b);
      confirm.autocomplete="off";
    }
    if(op==="CREATE"||op==="ASSIGN")field("Τίτλος","title");
    if(op==="CREATE"||op==="RESTORE"){
      const at=field(op==="CREATE"?"Έναρξη βλάβης · τοπική ώρα":"Αποκατάσταση · τοπική ώρα","at","datetime-local",local(Date.now()).slice(0,16));
      if(op==="CREATE")field("Περιγραφή","description","textarea").required=false;
      else{
        const from=local(b.episode_start);
        at.min=from;
        if(+new Date(at.value)<Date.parse(b.episode_start))at.value=from;
        field("Ενέργειες αποκατάστασης","note","textarea");
        put(form,"small","Πρόσθεσε κάθε διάστημα επίπτωσης χωριστά. Χωρίς διαστήματα θα καταγραφούν μηδενικοί χρόνοι.");
        const list=box(form,"intervals");
        button(form,"＋ Διάστημα επίπτωσης",()=>{
          const part=box(list,"interval");
          const kind=field("Επίπτωση","kind","select","",part);
          for(const [key,label] of Object.entries(types))put(kind,"option",label).value=key;
          const line=field("Γραμμή","line","text","",part);
          line.maxLength=60;
          kind.onchange=()=>{line.parentNode.hidden=line.disabled=kind.value!=="LINE"};
          kind.onchange();
          const start=field("Από","start","datetime-local",from,part);
          const end=field("Έως","end","datetime-local",at.value,part);
          start.min=end.min=from;
          button(part,"Αφαίρεση",()=>part.remove());
          impacts.push({part,kind,line,start,end});
        },"ub-add");
        field("Έλεγξα την επίπτωση σε εξοπλισμό, παροχή και γραμμές","reviewed","checkbox");
      }
    }
    if(op==="ASSIGN"){
      const who=field("Τεχνικός","person","select");
      put(who,"option","Επιλογή τεχνικού").value="";
      for(const t of data.people)put(who,"option",t.name+" · #"+t.id).value=t.id;
      put(form,"small","Η ανάθεση εμφανίζεται μόνο στο Utilities BD. Δεν αποστέλλεται ειδοποίηση.");
    }
    if(op==="DONE"){
      put(form,"p",b.tasks[index].title+" · "+b.tasks[index].name);
      Object.assign(field("Διάρκεια (min)","minutes","number"),{min:1,max:9999});
      field("Εργασίες που εκτελέστηκαν","note","textarea");
    }
    if(op==="VERIFY"){put(form,"p",totals(b));details(form,b);field("Τεκμηρίωση επαλήθευσης","note","textarea")}
    if(op==="REOPEN")field("Αιτία επανανοίγματος · νέα περίοδος από τώρα","note","textarea");
    if(op==="CLOSE")put(form,"p",totals(b));
    const error=box(form,"error");
    error.setAttribute("role","alert");
    const foot=put(form,"footer","");
    const cancel=button(foot,"Ακύρωση",()=>m.close());
    const submit=put(foot,"button",op==="CREATE"?"Αποθήκευση":names[op]);
    submit.type="submit";submit.className="ut-primary";
    if(op.startsWith("DELETE_"))submit.className="ub-danger";
    m.oncancel=e=>{if(submit.disabled)e.preventDefault()};
    const id=b?.id||crypto.randomUUID();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(submit.disabled)return;
      const fd=new FormData(form);
      const p={op,id,revision:data.revision};
      if(b)p.version=b.version;
      if(change){
        p.confirm=fd.get("confirm");
        if(op.endsWith("_TASK"))p.index=index;
        if(!fd.get("note").trim()){error.textContent="Συμπλήρωσε την αιτιολογία.";return}
      }
      for(const key of ["title","description","note"])if(fd.has(key))p[key]=fd.get(key).trim();
      if(fd.has("at"))p.at=iso(fd.get("at"));
      if(op==="ASSIGN")p.person=+fd.get("person");
      if(op==="DONE")Object.assign(p,{minutes:+fd.get("minutes"),index});
      if(op==="RESTORE"){
        p.reviewed=fd.has("reviewed");
        p.impact=impacts.filter(i=>i.part.isConnected).map(i=>({
          kind:i.kind.value,start:iso(i.start.value),end:iso(i.end.value),
          ...(i.line.disabled?{}:{line:i.line.value.trim()})
        }));
        if(p.impact.some(i=>Date.parse(i.start)<Date.parse(b.episode_start)||i.start>=i.end||i.end>p.at)){
          error.textContent="Τα διαστήματα πρέπει να είναι θετικά και εντός της περιόδου βλάβης.";return;
        }
      }
      submit.disabled=cancel.disabled=true;
      const current=controller;
      try{
        const result=await request(row.code,item.code,p,AbortSignal.timeout(15000),{breakdowns:true});
        m.close();
        if(current.signal.aborted)return;
        if(["CREATE","CLOSE","REOPEN","DELETE_BD","RECOVER_BD"].includes(op)){
          section=op==="DELETE_BD"?"deleted":op==="CLOSE"||(op==="RECOVER_BD"&&b.state==="CLOSED")?"history":"active";
          page=0;
        }
        show(code(result)+" · Αποθηκεύτηκε");
      }catch(err){
        error.textContent=err.reason==="reopen"?"Η εργασία είναι εκκρεμής. Κάνε πρώτα Reopen στη βλάβη.":
          err.status===409?"Η εγγραφή άλλαξε. Κλείσε τη φόρμα και πάτησε Ανανέωση.":
          err.status===400?"Έλεγξε τα στοιχεία και τις ώρες. Δεν επιτρέπονται μελλοντικοί χρόνοι.":
          "Η αποθήκευση δεν επιβεβαιώθηκε. Έλεγξε με Ανανέωση πριν δοκιμάσεις ξανά.";
        submit.disabled=cancel.disabled=false;
      }
    };
    m.showModal();
  }
  function card(work,data,b){
    const c=box(work,"card");
    const top=box(c,"row");
    box(top,"badge",code(b),"b");
    put(top,"b",b.state.replace("_"," "));
    if(b.verification)put(top,"b","✓ Verified");
    put(top,"span",stamp(b.started_at));
    put(c,"h3",b.title);
    box(c,"summary",b.deletion?"Deleted · "+stamp(b.deletion.at)+" · "+b.deletion.actor+" · "+b.deletion.note:totals(b));
    const more=put(c,"details","");
    put(more,"summary","Λεπτομέρειες & ιστορικό");
    details(more,b);
    const action=(parent,op,index)=>button(parent,names[op],()=>editor(data,op,b,index),"ub-"+op);
    if(b.deletion){
      if(!readOnly)action(box(c,"row"),"RECOVER_BD");
      return;
    }
    const active=["OPEN","IN_PROGRESS"].includes(b.state);
    let removed;
    for(const [index,t] of b.tasks.entries()){
      if(t.deleted){
        if(!readOnly){
          if(!removed){
            removed=put(c,"details","");
            put(removed,"summary","Deleted Tasks · "+b.tasks.filter(task=>task.deleted).length);
          }
          const line=box(removed,"row");
          put(line,"span","#"+(index+1)+" · "+t.title+" · "+t.name+" · "+stamp(t.deleted.at)+" · "+t.deleted.actor+" · "+t.deleted.note);
          if(active||t.done)action(line,"RECOVER_TASK",index);
          else put(line,"small","Εκκρεμής εργασία · απαιτείται Reopen για επαναφορά.");
        }
        continue;
      }
      if(!active&&(readOnly||!data.recovery))continue;
      const line=box(c,"row");
      put(line,"span",(t.done?"✓ ":"")+t.title+" · "+t.name+(t.done?" · "+t.done.minutes+" min":""));
      if(!readOnly&&!t.done&&b.state==="IN_PROGRESS")action(line,"DONE",index);
      if(!readOnly&&data.recovery)action(line,"DELETE_TASK",index);
    }
    const foot=box(c,"row");
    button(foot,"Print",()=>print(b,foot),"ub-print");
    if(readOnly)return;
    if(active){
      if(b.state==="OPEN")action(foot,"START");
      action(foot,"ASSIGN");
      if(b.state==="IN_PROGRESS"){
        const pending=b.tasks.some(t=>!t.done&&!t.deleted);
        action(foot,"RESTORE").disabled=pending;
        if(pending)put(foot,"small","Ολοκλήρωσε πρώτα τις εργασίες αποκατάστασης.");
      }
    }else{
      if(!b.verification)action(foot,"VERIFY");
      if(b.state==="RESTORED")action(foot,"CLOSE");
      action(foot,"REOPEN");
    }
    if(data.recovery)action(foot,"DELETE_BD");
  }
  async function show(message=""){
    stop();
    const current=controller=new AbortController();
    body.replaceChildren();
    const work=box(body,"work","Φόρτωση…");
    try{
      const data=await request(row.code,item.code,null,current.signal,{breakdowns:true,page,history:sections.indexOf(section)});
      if(current.signal.aborted)return;
      if(page&&!data.rows.length){page--;return show(message)}
      work.replaceChildren();
      const tools=box(work,"row");
      for(const key of sections){
        if(key==="deleted"&&(!data.recovery||readOnly))continue;
        const label=key[0].toUpperCase()+key.slice(1)+" · "+data[key];
        button(tools,label,()=>{section=key;page=0;show()},"ub-"+key)
          .setAttribute("aria-pressed",String(key===section));
      }
      button(tools,"↻ Ανανέωση",()=>show());
      if(!readOnly&&section==="active")button(tools,"＋ New Breakdown",()=>editor(data,"CREATE"),"ub-new");
      if(message)box(work,"message",message).setAttribute("role","status");
      if(!data.rows.length)put(work,"p",section==="deleted"?"Δεν υπάρχουν διαγραμμένες βλάβες.":section==="history"?"Δεν υπάρχουν κλειστές βλάβες.":"Δεν υπάρχουν ενεργές βλάβες.");
      for(const b of data.rows)card(work,data,b);
      const total=data[section];
      if(total>10){
        const nav=box(work,"row");
        button(nav,"‹ Previous",()=>{page--;show()}).disabled=!page;
        put(nav,"span",(page+1)+" / "+Math.ceil(total/10));
        button(nav,"Next ›",()=>{page++;show()}).disabled=(page+1)*10>=total;
      }
    }catch(error){
      if(current.signal.aborted)return;
      work.textContent="Δεν φορτώθηκαν οι βλάβες.";
      button(work,"Ανανέωση",()=>show());
    }
  }
  return {show,stop};
};
