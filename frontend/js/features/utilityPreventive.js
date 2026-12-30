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
  const detail=t=>[t.areas?.map(a=>a.name).join(" / "),t.section,t.unit,t.start&&t.start.slice(0,5)+" – "+t.end.slice(0,5),t.assigned_name].filter(Boolean).join(" · ");
  const stamp=s=>new Date(s).toLocaleString("el-GR",{timeZone:"Europe/Athens",dateStyle:"short",timeStyle:"short"});
  const code=p=>"U-"+p.kind+"-"+String(p.number).padStart(3,"0");
  const total=(p,actual=false)=>p.steps.reduce((n,t)=>n+(actual?t.log?.minutes||0:t.minutes),0);
  const system=item.code===row.code;
  const target=system?row.code+" · "+row.name+" · System PP":[row.name,item.location_name,item.code,item.name].join(" › ");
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
    line("p",p.target_label||target);
    line("p",frequency(p)+" · Προγραμματισμός "+date(p.due)+(p.closed_at?" · Ολοκλήρωση "+stamp(p.closed_at):" · Ανοικτή επίσκεψη")+" · Επόμενος κύκλος "+next(p));
    for(const [i,t] of p.steps.entries()){
      const box=line("div","");
      box.style.cssText="border-top:1px solid #bacde5;padding:12px 0;break-inside:avoid;white-space:pre-wrap";
      put(box,"b",(i+1)+". "+t.title);
      if(impact(t))put(box,"b"," · "+impact(t));
      if(detail(t))put(box,"div",detail(t));
      if(!t.log){put(box,"div","□ Εκκρεμεί · "+t.minutes+" min");continue}
      put(box,"div",[t.log.name,stamp(t.log.at),t.log.minutes+" min"].join(" · "));
      if(t.log.note)put(box,"div",t.log.note);
    }
    if(p.steps[0].document)line("p","PDF · "+p.steps[0].document.filename);
    line("b","Σύνολο "+total(p,true)+" min · Εκτίμηση "+total(p)+" min");
    w.onafterprint=()=>w.close();w.print();
  }

  function editor(data,op,p,index){
    const single=(p?.kind||kind)==="PM";
    const title={COVERAGE:"Περιοχές ανά εργασία",DOCUMENT:"Δελτίο συνεργείου · PDF",CREATE:single?"Νέα μεμονωμένη εργασία":"Νέο πακέτο προληπτικής συντήρησης",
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
    function coverage(parent,step){
      const box=node(parent,"pm-coverage");
      if(step)put(box,"b",step.title);
      else{
        const impact=field(box,"Impact","impact","select");
        for(const v of ["normal","safety","quality"])impact.add(new Option(v.toUpperCase(),v));
      }
      for(const area of data.areas){
        const label=put(box,"label",""),tick=put(label,"input","");
        tick.type="checkbox";tick.value=area.code;
        tick.checked=!!step?.areas.some(a=>a.code===area.code);
        label.append(area.location_name+" · "+area.name);
      }
    }
    let execution,pdf;
    if(op==="CREATE"){
      field(form,"Τίτλος","title","text");
      const pair=node(form,"pm-pair");
      field(pair,"Πρώτος κύκλος","due","date",data.today);
      if(system)field(form,"Έναρξη προγράμματος (προαιρετικά)","startTime","time","").required=false;
      const unit=field(pair,"Μονάδα συχνότητας","unit","select");
      unit.add(new Option("Ημερολογιακοί μήνες","months"));
      unit.add(new Option("Ημερολογιακά έτη","years"));
      if(data.supportsHours)unit.add(new Option("Ώρες λειτουργίας","frequency_hours"));
      const interval=field(form,"Συχνότητα","interval","number",system?1:3,120);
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
            line.querySelector("button").disabled=draft.children.length===1;
          });
        }
        function add(){
          const line=node(draft,"pm-draft-row");
          const input=field(line,"Εργασία","step","text");
          field(line,"Λεπτά","minutes","number",15);
          button(line,"×",()=>{line.remove();renumber()}).setAttribute("aria-label","Αφαίρεση εργασίας");
          if(system)coverage(line);
          renumber();return input;
        }
        add();add();
        button(form,"＋ Εργασία",()=>add().focus(),"pm-add");
      }
    }else if(op==="COVERAGE"){
      for(const step of p.steps)coverage(form,step);
    }else if(op==="DOCUMENT"){
      put(form,"p","Ένα PDF έως 8 MB για τον κύκλο "+p.cycle+". Μετά την αποθήκευση δεν αντικαθίσταται από εδώ.");
      pdf=field(form,"Δελτίο συνεργείου","file","file");pdf.accept="application/pdf";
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
    const submit=node(foot,"ut-primary",({DOCUMENT:"Επισύναψη",COVERAGE:"Αποθήκευση",REOPEN:"↶ Undo",ASSIGN:"Αποθήκευση",CREATE:"Δημιουργία",DONE:"✓ Done",UNDO:"Αναίρεση",CLOSE:"Επιβεβαίωση"})[op],"button");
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
      if(system&&(op==="CREATE"||op==="COVERAGE")){
        if(fd.get("startTime")){
          const [h,m]=fd.get("startTime").split(":").map(Number);
          if(h*60+m+payload.steps.reduce((sum,s)=>sum+s.minutes,0)>=1440){
            error.textContent="Το πρόγραμμα πρέπει να ολοκληρώνεται την ίδια ημέρα. Άφησε κενή την έναρξη για πολυήμερο πακέτο.";return;
          }
          payload.startTime=fd.get("startTime");
        }
        const areas=[...form.querySelectorAll(".pm-coverage")].map(box=>
          [...box.querySelectorAll("input:checked")].map(x=>x.value));
        if(areas.some(list=>!list.length)){error.textContent="Επίλεξε τουλάχιστον μία περιοχή ανά εργασία.";return}
        if(op==="CREATE")payload.steps.forEach((s,i)=>Object.assign(s,{areas:areas[i],impact:fd.getAll("impact")[i]}));
        else payload.areas=areas;
      }
      if(pdf&&(!pdf.files[0]||pdf.files[0].size>8388608)){error.textContent="Επίλεξε PDF έως 8 MB.";return}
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
        if(pdf){
          const file=pdf.files[0];
          payload.filename=file.name;
          payload.pdf=await new Promise((resolve,reject)=>{
            const r=new FileReader();r.onload=()=>resolve(r.result.split(",")[1]);r.onerror=reject;r.readAsDataURL(file);
          });
        }
        const result=await request(row.code,item.code,payload,AbortSignal.timeout(pdf?30000:15000),{preventive:true});
        if(!result.number)throw Error();
        if(!d.open)return;
        m.close();
        if(op==="CLOSE"||(single&&op==="DONE")){kind="history";page=0}
        if(op==="REOPEN"){kind=p.kind;page=0}
        if(op==="CREATE")page=0;
        show("Αποθηκεύτηκε "+code({kind:payload.kind||p.kind,number:result.number})+".");
      }catch(err){
        error.textContent=pdf?"Η επισύναψη δεν επιβεβαιώθηκε. Έλεγξε το PDF και ανανέωσε την επίσκεψη.":
          err.reason==="cycleChanged"?"Ο επόμενος κύκλος άλλαξε ή δεν υπάρχει ακριβές ιστορικό για αναίρεση.":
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
    const legacy=system&&p.source==="Production";
    const closed=legacy||!!p.closed_at,single=p.kind==="PM",n=p.steps.filter(t=>t.log).length;
    const ready=n===p.steps.length,late=p.due<data.today;
    const panel=node(host,"pm-card"),top=node(panel,"pm-top"),info=node(top,"");
    const badges=node(info,"pm-badges");
    if(system&&closed)node(badges,"pm-tag",legacy?"Production":"Utilities");
    node(badges,"pm-tag",legacy?"PP0022 · #"+p.visit:code(p));
    node(badges,"pm-tag "+(closed?"pm-ok":late?"pm-late":""),closed?"✓ Ολοκληρώθηκε":late?"Overdue":n?"Σε εξέλιξη":p.due===data.today?"Σήμερα":"Scheduled");
    node(badges,"up-label",legacy?"Μόνο ανάγνωση":"Κύκλος "+p.cycle);
    node(info,"pm-title",p.title);
    node(info,"up-label",legacy?"Δίκτυο Φ.Α. · nGas":p.target_label||item.location_name+" · "+item.code);
    if(system&&p.steps[0].start)node(info,"up-label",p.steps[0].start+" – "+p.steps.at(-1).end+" · "+total(p)+" min");
    const assign=data.canAssign&&!closed&&(!readOnly||plannerTasks);
    if(assign&&!single&&!ready)button(info,"Ανάθεση πακέτου",()=>editor(data,"ASSIGN",p,-1),"pm-assign");
    const meta=node(top,"pm-meta");
    for(const [label,value] of [["Ημερομηνία κύκλου",date(p.due)],["Συχνότητα",legacy?"Κάθε μήνα":frequency(p)],["Εκτίμηση",total(p)+" min"]]){
      const cell=node(meta,"");node(cell,"up-label",label);put(cell,"b",value);
    }
    if(!single){
      const progress=node(panel,"pm-progress");
      put(progress,"b",n+" / "+p.steps.length+" ολοκληρωμένες");
      const bar=put(progress,"progress","");bar.max=p.steps.length;bar.value=n;
      bar.setAttribute("aria-label","Πρόοδος επίσκεψης");
      put(progress,"span",total(p,true)+" min καταγράφηκαν");
    }
    const split=system&&!legacy?node(panel,"pm-system"):panel;
    const lines=system&&!legacy?node(split,"pm-steps"):panel;
    if(system&&!legacy){
      const toolbar=node(split,"pm-regions");
      const areas=new Map();
      for(const step of p.steps)for(const a of step.areas)areas.set(a.code,a);
      node(toolbar,"pm-caption","Φίλτρο περιοχής","b");
      const buttons=[];
      for(const a of [null,...areas.values()]){
        const matches=t=>!a||t.areas.some(x=>x.code===a.code);
        const label=a?a.location:"Όλο το σύστημα";
        const b=button(toolbar,label,()=>{
          for(const el of buttons)el.setAttribute("aria-pressed",String(el===b));
          lines.querySelectorAll(".pm-line").forEach((el,i)=>{el.hidden=!matches(p.steps[i])});
        },"pm-scope");
        buttons.push(b);
        b.dataset.area=a?.code||"";
        b.title=a?a.name:label;
        if(a&&[...areas.values()].some(x=>x!==a&&x.location===a.location))b.textContent+=" · "+a.name;
        put(b,"b",p.steps.filter(matches).length);
        b.setAttribute("aria-pressed",String(!a));
      }
      const doc=p.steps[0].document;
      if(!closed&&!readOnly&&!n&&!doc)button(toolbar,"Περιοχές ανά εργασία",()=>editor(data,"COVERAGE",p));
      if(!closed)button(toolbar,"Εκτύπωση προγράμματος",()=>printVisit(p,toolbar));
      node(toolbar,"pm-caption","Δελτίο συνεργείου","b");
      if(!doc&&(closed||readOnly))node(toolbar,"up-label","Χωρίς συνημμένο");
      if(doc)button(toolbar,"PDF · "+doc.filename,async()=>{
        try{
          const file=await request(row.code,item.code,null,AbortSignal.timeout(20000),
            {preventive:true,kind,page,pdf:p.id,cycle:p.cycle});
          const a=document.createElement("a");
          a.href=URL.createObjectURL(file);a.download=doc.filename;a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),60000);
        }catch{node(toolbar,"ut-error","Αδυναμία λήψης PDF.")}
      });
      else if(!closed&&!readOnly){
        if(data.documents)button(toolbar,"＋ Δελτίο PDF",()=>editor(data,"DOCUMENT",p));
        else node(toolbar,"up-label","Η αποθήκευση PDF δεν είναι διαθέσιμη.");
      }
    }
    for(const [i,t] of p.steps.entries()){
      const line=node(lines,"pm-line"),done=!!t.log;
      node(line,"pm-num"+(done?" pm-ok":""),done?"✓":String(i+1));
      const text=node(line,"");put(text,"b",t.title);
      if(impact(t))node(text,"pm-tag"+(t.impact==="safety"?" pm-late":""),impact(t),"span");
      if(assign&&!done)button(text,"Ανάθεση",()=>editor(data,"ASSIGN",p,i),"pm-assign");
      if(detail(t))node(text,"up-label",detail(t));
      if(done)node(text,"up-label",[t.log.name,stamp(t.log.at),t.log.note].filter(Boolean).join(" · "));
      node(line,"up-label",(done?"Διάρκεια "+t.log.minutes:"Εκτίμηση "+t.minutes)+" min");
      if(!closed&&(!readOnly||plannerTasks))button(line,done?"↶ Undo":"✓ Done",()=>editor(data,done?"UNDO":"DONE",p,i),done?"pm-undo":"pm-ok pm-done");
    }
    if(!single&&!closed&&!ready&&(!readOnly||plannerTasks)){
      button(info,"✓ Bulk Done",()=>{
        const visible=lines.querySelectorAll(".pm-line");
        const steps=p.steps.flatMap((t,index)=>t.log||visible[index].hidden?[]:
          [{index,title:t.title,minutes:t.minutes,detail:[impact(t),detail(t)].filter(Boolean).join(" · ")}]);
        if(!steps.length)return alert("Δεν υπάρχουν εκκρεμείς εργασίες στην επιλογή.");
        window.openPackageBulk({parent:d,title:code(p)+" · "+p.title,steps,people:data.people,
          save:payload=>request(row.code,item.code,{...payload,op:"BULK_DONE",id:p.id,revision:data.revision,
            version:p.version,note:""},AbortSignal.timeout(30000),{preventive:true}),
          after:()=>show("Οι επιλεγμένες εργασίες ολοκληρώθηκαν.")});
      },"pm-ok pm-bulk");
    }
    const foot=node(panel,"pm-bottom");
    if(legacy){
      node(foot,"up-label","Κλείσιμο "+stamp(p.closed_at));
      for(const file of p.files)button(foot,"PDF · "+file.name,()=>openTaskAttachment(file.id),"pm-file");
      button(foot,"Εκτύπωση Visit Report",()=>printPreventivePackageVisit(p.visit),"pm-print");
      return;
    }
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
        if(system&&key==="PM")continue;
        const b=button(tabs,(system&&key==="history"?"Ιστορικό PP":name)+" · "+data[key],()=>{kind=key;page=0;show()});
        b.dataset.kind=key;b.setAttribute("aria-pressed",String(key===kind));
      }
      button(tools,"↻ Ανανέωση",()=>show());
      if(system&&!data.areas?.length)node(host,"pm-message","Δημιούργησε πρώτα μια περιοχή σε εγκεκριμένη τοποθεσία.");
      if(!readOnly&&kind!=="history"&&(!system||data.areas?.length))button(tools,kind==="PM"?"＋ Preventive Task":"＋ Preventive Package",()=>editor(data,"CREATE"),"ut-primary pm-new");
      if(data.historyUnavailable)node(host,"ut-error","Το ιστορικό Production δεν φορτώθηκε πλήρως. Δοκίμασε Ανανέωση.");
      if(message)node(host,"pm-message",message).setAttribute("role","status");
      if(!data.rows.length&&!(kind==="history"&&data.historyUnavailable))node(host,"up-empty",kind==="history"?"Δεν έχουν κλείσει κύκλοι συντήρησης.":kind==="PP"?"Δεν υπάρχουν πακέτα.":"Δεν υπάρχουν μεμονωμένες εργασίες.");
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
