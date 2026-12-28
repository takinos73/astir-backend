// Loaded on demand by the Utilities profile. No Production task state is shared.
window.utilityPlanned=function({d,body,row,item,put,button,request,readOnly,plannerTasks=false,select}){
  let controller;
  const stop=()=>controller?.abort();
  const date=s=>s.split("-").reverse().join("/");
  const finished=j=>new Date(j.finished_at).toLocaleDateString("el-GR",{timeZone:"Europe/Athens"});
  const code=j=>"U-WO-"+String(j.wo).padStart(4,"0");
  const target=row.name+" › "+item.location_name+" › "+item.code+" · "+item.name;
  const node=(p,cls,text="",tag="div")=>{
    const n=put(p,tag,text);n.className=cls;return n;
  };
  function modal(title){
    const m=node(d,"ut-editor um-dialog up-editor wo-dialog","","dialog");
    m.setAttribute("aria-label",title);
    put(put(m,"header",""),"h2",title);
    m.onclose=()=>m.remove();
    return m;
  }
  function preview(j){
    const m=modal("Work Order · "+code(j));
    const content=node(m,"wo-paper");
    put(content,"b","ASTIR CMMS · Utilities · Planned");
    put(content,"h3",j.title);
    const lines=[
      ["Στόχος",target],[item.kind==="AREA"?"Όρια περιοχής":"Serial Number",item.kind==="AREA"?item.bounds:item.serial_number],
      ["Κατάσταση",j.finished_at?"Done":"Open"],["Προθεσμία",date(j.due)],["Εκτίμηση",j.minutes+" min"],
      ["Ανάθεση",j.assigned_name||"Χωρίς ανάθεση"],["Οδηγίες",j.notes]
    ];
    if(j.finished_at)lines.push(["Ολοκλήρωση",finished(j)],["Τεχνικός",j.performed_name],
      ["Διάρκεια",j.actual+" min"],["Παρατηρήσεις",j.comment]);
    for(const [key,value] of lines)put(content,"p",key+" · "+(value||"—"));
    const foot=put(m,"footer","");
    button(foot,"Κλείσιμο",()=>m.close());
    button(foot,"Εκτύπωση",()=>{
      const w=window.open("","_blank");
      if(!w){put(content,"p","Επίτρεψε τα αναδυόμενα παράθυρα για εκτύπωση.");return}
      w.opener=null;
      const doc=w.document;
      doc.title="astir-cmms_"+code(j)+"Report";
      doc.documentElement.lang="el";
      doc.body.style.cssText="margin:32px;font:15px/1.5 Segoe UI,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere";
      put(doc.body,"h2","Work Order · "+code(j));
      doc.body.append(doc.importNode(content,true));
      w.onafterprint=()=>w.close();
      w.print();
    },"ut-primary");
    m.showModal();
  }
  function editor(op,data,j){
    const done=op==="DONE",undo=op==="UNDO";
    const m=modal(({CREATE:"Νέα εργασία",EDIT:"Edit",DONE:"Ολοκλήρωση",UNDO:"Αναίρεση"})[op]+" · "+(j?code(j):"Planned"));
    const form=put(m,"form","");
    node(form,"wo-target",target);
    const payload={op,id:j?.id||crypto.randomUUID(),revision:item.revision,version:j?.version};
    function field(label,key,type,value,required=true){
      const wrap=put(form,"label",label);
      const n=put(wrap,["select","textarea"].includes(type)?type:"input","");
      if(n.tagName==="INPUT")n.type=type;
      n.name=key;n.required=required;
      if(type==="number"){n.min=1;n.max=99999;n.step=1}
      if(type==="text"){n.maxLength=160;n.pattern=".*\\S.*"}
      if(type==="date"){n.min="1900-01-01";n.max="9999-12-31"}
      if(type==="textarea"){n.maxLength=1500;n.rows=3}
      if(type==="select"){
        put(n,"option",done?"Επίλεξε τεχνικό":"Χωρίς ανάθεση").value="";
        for(const t of data.people)put(n,"option",t.name+" · #"+t.id).value=t.id;
        if(value&&!data.people.some(t=>t.id===value)){
          if(done)value="";
          else put(n,"option","Μη ενεργός · επίλεξε νέα ανάθεση").value="inactive";
        }
      }
      n.value=value??"";
      if(type==="select"&&n.selectedIndex<0)n.value="inactive";
    }
    if(done||undo)put(form,"b",j.title);
    else{
      field("Τίτλος εργασίας","title","text",j?.title);
      field("Προθεσμία","due","date",j?.due||data.today);
      field("Εκτίμηση (min)","minutes","number",j?.minutes||30);
    }
    if(undo)put(form,"p","Επαναφορά στα Planned Tasks με προθεσμία "+date(j.due)+". Η ολοκλήρωση παραμένει στο αρχείο ελέγχου.");
    else{
      field(done?"Εκτέλεση από":"Ανάθεση σε","person","select",j?.assignee,done);
      if(done)field("Πραγματική διάρκεια (min)","actual","number",j.minutes);
      field(done?"Παρατηρήσεις":"Οδηγίες",done?"comment":"notes","textarea",done?"":j?.notes,false);
    }
    const execution=done&&window.utilityExecutionTime(form);
    const error=node(form,"ut-error");error.setAttribute("role","alert");
    const foot=put(form,"footer","");
    const cancel=button(foot,"Ακύρωση",()=>m.close());
    const submit=node(foot,"ut-primary",done?"✓ Done":undo?"Επαναφορά":"Αποθήκευση","button");
    submit.type="submit";
    m.oncancel=e=>{if(form.inert)e.preventDefault()};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(form.inert||submit.disabled)return;
      const values=Object.fromEntries(new FormData(form));
      if(execution&&!execution(values,error))return;
      if(values.person==="inactive"){error.textContent="Επίλεξε ενεργό τεχνικό ή Χωρίς ανάθεση.";return}
      for(const k of ["minutes","actual","person"])if(k in values)values[k]=values[k]?Number(values[k]):null;
      form.inert=true;error.textContent="Αποθήκευση…";
      try{
        const result=await request(row.code,item.code,{...payload,...values},AbortSignal.timeout(15000),{});
        if(!result.wo)throw Error();
        if(d.open){m.close();select(done)}
      }catch(err){
        error.textContent=err.status===400?"Έλεγξε τα στοιχεία και τον τεχνικό.":
          err.status===409?"Η εγγραφή άλλαξε ή έχει ήδη αποθηκευτεί. Κλείσε και άνοιξε ξανά την καρτέλα.":
          "Η αποθήκευση δεν επιβεβαιώθηκε. Ανανέωσε πριν επαναλάβεις.";
        submit.disabled=err.status!==400;
        cancel.textContent="Κλείσιμο";
      }finally{form.inert=false}
    };
    m.showModal();
  }
  async function show(history,page=0){
    stop();
    controller=new AbortController();
    const {signal}=controller;
    const timer=setTimeout(()=>controller.abort(),15000);
    body.textContent="Φόρτωση εργασιών…";
    try{
      const data=await request(row.code,item.code,null,signal,{history,page});
      if(!d.open||signal.aborted)return;
      if(data.revision!==item.revision){body.textContent="Η εγγραφή άλλαξε. Ανανέωσε την απογραφή.";return}
      const count=history?data.done:data.open;
      if(page>0&&count<=page*20)return show(history,0);
      body.replaceChildren();
      const stats=node(body,"wo-stats");
      for(const [label,n] of [["Planned",data.open],["Overdue",data.overdue],["Εκτίμηση",data.estimate+"′"],["Done",data.done]]){
        const cell=node(stats,"",label);put(cell,"b",String(n));
      }
      const list=node(body,"wo-list"),head=node(list,"wo-head");
      put(head,"b",history?"Ιστορικό εργασιών":"Προγραμματισμένες εργασίες");
      button(head,"↻ Ανανέωση",()=>show(history,page));
      if(!readOnly)button(head,"＋ Planned Task",()=>editor("CREATE",data),"ut-primary wo-new");
      if(!count)node(list,"up-empty",history?"Δεν υπάρχουν ολοκληρωμένες εργασίες.":"Δεν υπάρχουν ανοιχτές εργασίες.");
      for(const j of data.jobs){
        const line=node(list,"wo-job");
        const info=node(line,"");
        node(info,"wo-tag","Planned","span");node(info,"wo-code",code(j),"span");
        put(info,"b",j.title);
        const timing=node(line,""),late=!history&&j.due<data.today;
        node(timing,"wo-tag"+(history?" wo-ok":late?" wo-late":""),history?"✓ Done":late?"Overdue":j.due===data.today?"Σήμερα":"Scheduled","span");
        node(timing,"up-label",history?finished(j):date(j.due));
        const person=node(line,"",history?j.performed_name:j.assigned_name||"Χωρίς ανάθεση");
        node(person,"up-label",(history?"Διάρκεια "+j.actual:"Εκτίμηση "+j.minutes)+" min");
        const actions=node(line,"wo-actions");
        button(actions,"WO",()=>preview(j),"wo-print").title="Προβολή και εκτύπωση Work Order";
        if(readOnly&&!plannerTasks)continue;
        if(history)button(actions,"↶ Undo",()=>editor("UNDO",data,j),"wo-undo");
        else{
          button(actions,"Edit",()=>editor("EDIT",data,j),"wo-edit");
          button(actions,"✓ Done",()=>editor("DONE",data,j),"wo-ok wo-done");
        }
      }
      if(count>20){
        const pager=node(list,"wo-head");
        button(pager,"‹ Previous",()=>show(history,page-1)).disabled=!page;
        put(pager,"span",(page+1)+" / "+Math.ceil(count/20));
        button(pager,"Next ›",()=>show(history,page+1)).disabled=(page+1)*20>=count;
      }
    }catch{
      if(!d.open||controller.signal!==signal||!body.classList.contains("ut-orders"))return;
      body.textContent="Δεν φορτώθηκαν οι εργασίες. ";
      button(body,"Ανανέωση",()=>show(history,page));
    }finally{clearTimeout(timer)}
  }
  return {show,stop};
};
