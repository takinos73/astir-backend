// Phase 6.3. All dates and transitions come from the Utilities service.
window.utilityPreventive=function({d,body,row,item,put,button,request,readOnly,plannerTasks=false,initial}){
  let controller,kind=initial?.kind||"PP",page=initial?.page||0;
  const stop=()=>controller?.abort();
  const date=s=>s.split("-").reverse().join("/");
  const days=hours=>Math.round(hours*7/120);
  const frequency=p=>p.frequency_hours?p.frequency_hours+" h · "+days(p.frequency_hours)+" ημ.":
    p.months===1?"Κάθε μήνα":p.months===12?"Κάθε έτος":"Κάθε "+p.months+" μήνες";
  const next=p=>p.next_due?date(p.next_due):p.months?
    "+"+p.months+(p.months===1?" μήνας":" μήνες")+" από την τελευταία εκτέλεση":
    "+"+days(p.frequency_hours)+" ημ. από "+"την τελευταία εκτέλεση";
  const impact=t=>["quality","safety"].includes(t.impact)?t.impact.toUpperCase():"";
  const detail=t=>[t.section,t.unit,t.start&&t.start.slice(0,5)+" – "+t.end.slice(0,5),t.assigned_name].filter(Boolean).join(" · ");
  const stamp=s=>new Date(s).toLocaleString("el-GR",{timeZone:"Europe/Athens",dateStyle:"short",timeStyle:"short"});
  const code=p=>"U-"+p.kind+"-"+String(p.number).padStart(3,"0");
  const total=(p,actual=false)=>p.steps.reduce((n,t)=>n+(actual?t.log?.minutes||0:t.minutes),0);
  const target=[row.name,item.location_name,item.code,item.name].join(" › ");
  const node=(parent,cls,text="",tag="div")=>{
    const n=put(parent,tag,text);n.className=cls;return n;
  };
  function printVisit(p,host){
    const w=window.open("","_blank");
    if(!w){put(host,"p","Επίτρεψε τα αναδυόμενα παράθυρα για εκτύπωση.");return}
    w.opener=null;
    const doc=w.document;
    doc.title="astir-cmms_"+code(p)+"_C"+p.cycle+"Report";
    doc.documentElement.lang="el";
    doc.body.style.cssText="margin:30px;font:14px/1.5 Segoe UI,sans-serif;overflow-wrap:anywhere;color:#102944";
    const line=(tag,text)=>put(doc.body,tag,text);
    line("b","ASTIR CMMS  /  UTILITIES  ·  "+code(p)+"  ·  Κύκλος "+p.cycle);
    line("h2",p.title);
    line("p",p.target_label);
    line("p",frequency(p)+" · Προγραμματισμός "+date(p.due)+" · Ολοκλήρωση "+stamp(p.closed_at)+" · Επόμενος κύκλος "+next(p));
    for(const [i,t] of p.steps.entries()){
      const box=line("div","");
      box.style.cssText="border-top:1px solid #bacde5;padding:12px 0;break-inside:avoid;white-space:pre-wrap";
      put(box,"b",(i+1)+". "+t.title);
      if(impact(t))put(box,"b"," · "+impact(t));
      if(detail(t))put(box,"div",detail(t));
      put(box,"div",[t.log.name,stamp(t.log.at),t.log.minutes+" min"].join(" · "));
      if(t.log.note)put(box,"div",t.log.note);
    }
    line("b","Σύνολο "+total(p,true)+" min · Εκτίμηση "+total(p)+" min");
    w.onafterprint=()=>w.close();w.print();
  }

  function editor(data,op,p,index){
    const single=(p?.kind||kind)==="PM";
    const title={CREATE:single?"Νέα μεμονωμένη εργασία":"Νέο πακέτο προληπτικής συντήρησης",
      ASSIGN:index===-1?"Ανάθεση εκκρεμών εργασιών πακέτου":"Ανάθεση εργασίας",
      REOPEN:"Αναίρεση κλειστού κύκλου",DONE:"Ολοκλήρωση εργασίας",UNDO:"Αναίρεση ολοκλήρωσης",CLOSE:"Κλείσιμο επίσκεψης"}[op];
    const m=node(d,"ut-editor um-dialog up-editor pm-dialog","","dialog");
    m.setAttribute("aria-label",title);
    m.onclose=()=>m.remove();
    put(put(m,"header",""),"h2",title);
    const form=put(m,"form","");
    node(form,"pm-target",target);
    const payload={op,id:p?.id||crypto.randomUUID(),revision:data.revision,version:p?.version,index};
    if(p)put(form,"b",code(p)+" · "+(p.steps[index]?.title||p.title));
    function field(parent,label,key,type,value="",max){
      const wrap=put(parent,"label",label);
      const n=put(wrap,["select","textarea"].includes(type)?type:"input","");
      if(n.tagName==="INPUT")n.type=type;
      n.name=key;n.required=type!=="textarea";
      if(type==="number"){n.min=1;n.max=max||9999;n.step=1}
      if(type==="text"){n.maxLength=120;n.pattern=".*\\S.*"}
      if(type==="date"){n.min="1900-01-01";n.max="9900-12-31"}
      if(type==="textarea"){n.maxLength=500;n.rows=3}
      n.value=value;return n;
    }
    let execution;
    if(op==="CREATE"){
      field(form,"Τίτλος","title","text");
      const pair=node(form,"pm-pair");
      field(pair,"Πρώτος κύκλος","due","date",data.today);
      const unit=field(pair,"Μονάδα συχνότητας","unit","select");
      unit.add(new Option("Ημερολογιακοί μήνες","months"));
      unit.add(new Option("Ημερολογιακά έτη","years"));
      if(data.supportsHours)unit.add(new Option("Ώρες λειτουργίας","frequency_hours"));
      const interval=field(form,"Συχνότητα","interval","number",3,120);
      const hint=node(form,"pm-target");
      hint.setAttribute("aria-live","polite");
      const explain=()=>{
        const hours=unit.value==="frequency_hours";
        const n=interval.valueAsNumber;
        hint.textContent=hours?"120 ώρες = 1 εβδομάδα. "+(interval.validity.valid?
          (days(n)===0?"Προσοχή, η επόμενη προθεσμία πέφτει την ίδια ημέρα.":
            "Επόμενος κύκλος σε "+days(n)+" ημέρες από "+(single?"το Done.":"την τελευταία εκτέλεση.")):""):
          !single&&data.ppFromCompletion?"Ο επόμενος κύκλος υπολογίζεται από την τελευταία εκτέλεση του πακέτου.":
          "Σταθερός κύκλος από την πρώτη ημερομηνία. 6 μήνες = εξάμηνο · 12 μήνες = έτος.";
      };
      unit.onchange=()=>{
        interval.max={months:120,years:10,frequency_hours:2147483647}[unit.value];
        interval.value={months:3,years:1,frequency_hours:120}[unit.value];
        explain();
      };
      interval.oninput=explain;explain();
      if(single)field(form,"Εκτίμηση (min)","minutes","number",15);
      else{
        const draft=node(form,"pm-draft");
        function renumber(){
          [...draft.children].forEach((line,i)=>{
            line.firstChild.firstChild.textContent="Εργασία "+(i+1);
            line.lastChild.disabled=draft.children.length===1;
          });
        }
        function add(){
          const line=node(draft,"pm-draft-row");
          const input=field(line,"Εργασία","step","text");
          field(line,"Λεπτά","minutes","number",15);
          button(line,"×",()=>{line.remove();renumber()}).setAttribute("aria-label","Αφαίρεση εργασίας");
          renumber();return input;
        }
        add();add();
        button(form,"＋ Εργασία",()=>add().focus(),"pm-add");
      }
    }else if(op==="ASSIGN"){
      const who=field(form,"Τεχνικός ή καταχωρημένο συνεργείο","person","select");
      put(who,"option","Επιλογή…").value="";
      for(const t of data.people)put(who,"option",t.name+" · #"+t.id).value=t.id;
      put(who,"option","Αφαίρεση ανάθεσης").value="clear";
      if(index===-1)node(form,"pm-target","Αντικαθιστά τις αναθέσεις όλων των εκκρεμών βημάτων.");
      put(form,"p","Η ανάθεση διατηρείται και στους επόμενους κύκλους.");
    }else if(op==="DONE"){
      if(impact(p.steps[index]))node(form,"pm-tag",impact(p.steps[index]));
      const who=field(form,"Εκτέλεση από","person","select");
      put(who,"option","Επίλεξε τεχνικό").value="";
      for(const t of data.people)put(who,"option",t.name+" · #"+t.id).value=t.id;
      execution=window.utilityExecutionTime(form);
      field(form,"Πραγματική διάρκεια (min)","actual","number",p.steps[index].minutes);
      field(form,"Παρατηρήσεις","note","textarea");
      if(single)node(form,"pm-target","Με το Done κλείνει ο κύκλος. Επόμενος κύκλος "+next(p)+".");
    }else if(op==="REOPEN"){
      put(form,"p","Επαναφορά προθεσμίας "+date(p.due)+". "+(single?"Η εργασία επιστρέφει στις εκκρεμότητες.":"Η επίσκεψη ανοίγει με τα ολοκληρωμένα βήματα. Κάνε Undo στο βήμα που χρειάζεται διόρθωση."));
      const reason=field(form,"Αιτία αναίρεσης","reason","textarea");
      reason.required=true;reason.minLength=3;
    }else if(op==="UNDO"){
      put(form,"p","Η εργασία επιστρέφει στις εκκρεμότητες της ίδιας επίσκεψης. Η αναίρεση καταγράφεται.");
    }else{
      put(form,"div",p.steps.length+" ολοκληρωμένες εργασίες · "+total(p,true)+" min");
      node(form,"pm-target","Κλείσιμο κύκλου "+date(p.due)+" · Επόμενος κύκλος "+next(p));
      put(form,"div","Η επίσκεψη θα περάσει στο ιστορικό. Ο Admin μπορεί να την ανοίξει ξανά μόνο αν δεν έχει αλλάξει ο επόμενος κύκλος.");
    }
    const error=node(form,"ut-error");error.setAttribute("role","alert");
    const foot=put(form,"footer","");
    const cancel=button(foot,"Ακύρωση",()=>m.close());
    const submit=node(foot,"ut-primary",({REOPEN:"↶ Undo",ASSIGN:"Αποθήκευση",CREATE:"Δημιουργία",DONE:"✓ Done",UNDO:"Αναίρεση",CLOSE:"Επιβεβαίωση"})[op],"button");
    submit.type="submit";
    m.oncancel=e=>{if(form.inert)e.preventDefault()};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(form.inert||submit.disabled)return;
      const fd=new FormData(form);
      if(op==="CREATE"){
        const title=fd.get("title").trim(),minutes=fd.getAll("minutes");
        const steps=(single?[title]:fd.getAll("step")).map((s,i)=>({title:s.trim(),minutes:Number(minutes[i])}));
        const unit=fd.get("unit"),interval=Number(fd.get("interval"));
        Object.assign(payload,{kind,title,due:fd.get("due"),steps},
          unit==="frequency_hours"?{frequency_hours:interval}:{months:interval*(unit==="years"?12:1)});
      }
      if(op==="ASSIGN")payload.person=fd.get("person")==="clear"?null:+fd.get("person");
      if(execution&&!execution(payload,error))return;
      if(op==="REOPEN"){
        const reason=fd.get("reason").trim();
        if(reason.length<3){error.textContent="Συμπλήρωσε αιτία αναίρεσης.";return}
        Object.assign(payload,{kind:p.kind,cycle:p.cycle,reason});
      }
      if(op==="DONE")Object.assign(payload,{person:+fd.get("person"),actual:+fd.get("actual"),note:fd.get("note").trim()});
      form.inert=true;error.textContent="Αποθήκευση…";
      try{
        const result=await request(row.code,item.code,payload,AbortSignal.timeout(15000),{preventive:true});
        if(!result.number)throw Error();
        if(!d.open)return;
        m.close();
        if(op==="CLOSE"||(single&&op==="DONE")){kind="history";page=0}
        if(op==="REOPEN"){kind=p.kind;page=0}
        if(op==="CREATE")page=0;
        show("Αποθηκεύτηκε "+code({kind:payload.kind||p.kind,number:result.number})+".");
      }catch(err){
        error.textContent=err.reason==="cycleChanged"?"Ο επόμενος κύκλος άλλαξε ή δεν υπάρχει ακριβές ιστορικό για αναίρεση.":
          err.reason==="executionDate"?"Η ώρα πρέπει να είναι μετά την προηγούμενη επίσκεψη και μέχρι τώρα.":
          err.reason==="duplicate"?"Υπάρχει ήδη αντίστοιχη εγγραφή. Έλεγξε τη λίστα.":
          err.status===409?"Η επίσκεψη άλλαξε. Κλείσε το παράθυρο και κάνε ανανέωση.":
          err.status===400?"Έλεγξε τα στοιχεία και τον τεχνικό.":
          "Η αποθήκευση δεν επιβεβαιώθηκε. Ανανέωσε πριν επαναλάβεις.";
        submit.disabled=err.status!==400;
      }finally{form.inert=false}
    };
    m.showModal();
  }

  function card(host,data,p){
    const closed=!!p.closed_at,single=p.kind==="PM",n=p.steps.filter(t=>t.log).length;
    const ready=n===p.steps.length,late=p.due<data.today;
    const panel=node(host,"pm-card"),top=node(panel,"pm-top"),info=node(top,"");
    const badges=node(info,"pm-badges");
    node(badges,"pm-tag",code(p));
    node(badges,"pm-tag "+(closed?"pm-ok":late?"pm-late":""),closed?"✓ Ολοκληρώθηκε":late?"Overdue":n?"Σε εξέλιξη":p.due===data.today?"Σήμερα":"Scheduled");
    node(badges,"up-label","Κύκλος "+p.cycle);
    node(info,"pm-title",p.title);
    node(info,"up-label",p.target_label||item.location_name+" · "+item.code);
    const assign=data.canAssign&&!closed&&(!readOnly||plannerTasks);
    if(assign&&!single&&!ready)button(info,"Ανάθεση πακέτου",()=>editor(data,"ASSIGN",p,-1),"pm-assign");
    const meta=node(top,"pm-meta");
    for(const [label,value] of [["Ημερομηνία κύκλου",date(p.due)],["Συχνότητα",frequency(p)],["Εκτίμηση",total(p)+" min"]]){
      const cell=node(meta,"");node(cell,"up-label",label);put(cell,"b",value);
    }
    if(!single){
      const progress=node(panel,"pm-progress");
      put(progress,"b",n+" / "+p.steps.length+" ολοκληρωμένες");
      const bar=put(progress,"progress","");bar.max=p.steps.length;bar.value=n;
      bar.setAttribute("aria-label","Πρόοδος επίσκεψης");
      put(progress,"span",total(p,true)+" min καταγράφηκαν");
    }
    for(const [i,t] of p.steps.entries()){
      const line=node(panel,"pm-line"),done=!!t.log;
      node(line,"pm-num"+(done?" pm-ok":""),done?"✓":String(i+1));
      const text=node(line,"");put(text,"b",t.title);
      if(impact(t))node(text,"pm-tag"+(t.impact==="safety"?" pm-late":""),impact(t),"span");
      if(assign&&!done)button(text,"Ανάθεση",()=>editor(data,"ASSIGN",p,i),"pm-assign");
      if(detail(t))node(text,"up-label",detail(t));
      if(done)node(text,"up-label",[t.log.name,stamp(t.log.at),t.log.note].filter(Boolean).join(" · "));
      node(line,"up-label",(done?"Διάρκεια "+t.log.minutes:"Εκτίμηση "+t.minutes)+" min");
      if(!closed&&(!readOnly||plannerTasks))button(line,done?"↶ Undo":"✓ Done",()=>editor(data,done?"UNDO":"DONE",p,i),done?"pm-undo":"pm-ok pm-done");
    }
    const foot=node(panel,"pm-bottom");
    node(foot,"up-label",(closed?"Κλείσιμο "+stamp(p.closed_at):single?"Ανανέωση με το Done":ready?"Έτοιμη για κλείσιμο":"Εκκρεμούν "+(p.steps.length-n)+" εργασίες")+" · Επόμενος κύκλος "+next(p));
    if(closed&&p.version&&(!readOnly||(plannerTasks&&single)))button(foot,"↶ Undo",()=>editor(data,"REOPEN",p),"pm-undo");
    if(closed)button(foot,"Εκτύπωση",()=>printVisit(p,foot),"pm-print");
    else if(!single&&!readOnly)button(foot,"Κλείσιμο επίσκεψης",()=>editor(data,"CLOSE",p),"ut-primary pm-close").disabled=!ready;
  }

  async function show(message=""){
    stop();
    const current=controller=new AbortController();
    const timer=setTimeout(()=>current.abort(),15000);
    body.textContent="Φόρτωση προληπτικών εργασιών…";
    try{
      const data=await request(row.code,item.code,null,current.signal,{preventive:true,kind,page});
      if(!d.open||current!==controller||current.signal.aborted)return;
      if(data.revision!==item.revision){body.textContent="Η εγγραφή άλλαξε. Ανανέωσε την απογραφή.";return}
      if(page>0&&!data.rows.length){page=0;return show(message)}
      body.replaceChildren();
      const host=node(body,"pm-work"),tools=node(host,"pm-tools"),tabs=node(tools,"pm-switch");
      for(const [key,name] of [["PP","Πακέτα"],["PM","Μεμονωμένες"],["history","Ιστορικό PP / PM"]]){
        const b=button(tabs,name+" · "+data[key],()=>{kind=key;page=0;show()});
        b.dataset.kind=key;b.setAttribute("aria-pressed",String(key===kind));
      }
      button(tools,"↻ Ανανέωση",()=>show());
      if(!readOnly&&kind!=="history")button(tools,kind==="PM"?"＋ Preventive Task":"＋ Preventive Package",()=>editor(data,"CREATE"),"ut-primary pm-new");
      if(message)node(host,"pm-message",message).setAttribute("role","status");
      if(!data.rows.length)node(host,"up-empty",kind==="history"?"Δεν έχουν κλείσει κύκλοι συντήρησης.":kind==="PP"?"Δεν υπάρχουν πακέτα.":"Δεν υπάρχουν μεμονωμένες εργασίες.");
      for(const p of data.rows)card(host,data,p);
      if(data[kind]>10){
        const pager=node(host,"pm-bottom");
        button(pager,"‹ Previous",()=>{page--;show()}).disabled=page===0;
        put(pager,"span",(page+1)+" / "+Math.ceil(data[kind]/10));
        button(pager,"Next ›",()=>{page++;show()}).disabled=(page+1)*10>=data[kind];
      }
    }catch{
      if(!d.open||current!==controller)return;
      body.textContent=message+" Δεν φορτώθηκαν οι προληπτικές εργασίες. ";
      button(body,"Ανανέωση",()=>show());
    }finally{clearTimeout(timer)}
  }
  return {show,stop(){stop();controller=null}};
};
