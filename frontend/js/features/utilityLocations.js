// The explorer reads the same active registry as System View. No additional write path.
window.createUtilitiesExplorer = function({panel,overview,systems,registry,put,icon,symbol,normalize,
  loadAssets,profileRequest,showSystem,refresh,mode,site,update,suspended}){
  const node=(parent,cls,text="",tag="div")=>{
    const n=put(parent,tag,text);n.className=cls;return n;
  };
  const button=(parent,label,fn,cls="")=>{
    const b=node(parent,cls,label,"button");b.type="button";b.onclick=fn;return b;
  };
  const paths={
    pin:"M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13M15 9a3 3 0 1 0-6 0 3 3 0 1 0 6 0",
    matrix:"M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18",
    systems:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    refresh:"M20 5v6h-6M4 19v-6h6M4 10a8 8 0 0 1 14-4l2 4M20 14a8 8 0 0 1-14 4l-2-4"
  };
  const glyph=k=>Object.hasOwn(paths,k)?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>':icon(k);
  const mark=(parent,k)=>node(parent,"ul-mark").innerHTML=glyph(k);
  const {locations}=registry;
  const connected=l=>systems.filter(s=>Object.hasOwn(registry.systems[s.code].links,l.code));
  const links=(s,l)=>registry.systems[s.code].links[l.code];
  const list=node(panel,"ul-nav");overview.before(list);
  const page=node(panel,"ul-page");overview.after(page);
  const menu=["Systems","Locations","Matrix"].map((label,i)=>{
    const b=button(list,label,()=>switchMode(i),"ul-"+label.toLowerCase());
    b.insertAdjacentHTML("afterbegin",glyph(["systems","pin","matrix"][i]));
    return b;
  });
  const reload=button(list,"Ανανέωση",refresh,"ul-reload");
  reload.setAttribute("aria-label","Ανανέωση Utilities");
  reload.insertAdjacentHTML("afterbegin",glyph("refresh"));
  let controller,active=locations.find(l=>l.code===site)||locations[0],tab=0;
  function switchMode(next){
    controller?.abort();
    mode=next;
    update(mode,active?.code);
    menu.forEach((b,i)=>b.setAttribute("aria-pressed",String(i===mode)));
    page.replaceChildren();
    page.hidden=mode===0;overview.hidden=mode!==0;reload.hidden=mode===0;
    panel.classList.toggle("ut-expanded",mode!==0);
    panel.querySelector("#utility-title").textContent=["Utility Systems","Locations Explorer","Systems × Locations"][mode];
    panel.scrollTop=0;
    if(mode===1)browse();
    if(mode===2){
      if(!locations.length||!systems.length)node(page,"ul-note","Δεν υπάρχουν τοποθεσίες ή συστήματα.");
      else{
        node(page,"ul-note","✓ Εγκεκριμένη σύνδεση · Επίλεξε κελί για διαχείριση στο αντίστοιχο σύστημα.");
        window.renderUtilityMatrix(page,locations,systems,registry,put,button,(s,l)=>showSystem(s,l.code));
      }
    }
  }
  function browse(){
    if(!active){node(page,"ul-note","Δεν υπάρχουν τοποθεσίες. Η προσθήκη γίνεται από το Locations του συστήματος.");return}
    const layout=node(page,"ul-layout");
    const aside=node(layout,"ul-aside");
    node(aside,"ul-title","Τοποθεσίες · "+locations.length);
    const search=node(aside,"ul-search","","input");
    search.type="search";search.placeholder="Όνομα ή κωδικός…";
    search.setAttribute("aria-label","Αναζήτηση τοποθεσίας");
    const choices=node(aside,"ul-choices");
    const main=node(layout,"ul-main");
    main.setAttribute("aria-live","polite");
    function highlight(){
      for(const b of choices.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.code===active.code));
    }
    function filter(){
      choices.replaceChildren();
      for(const l of locations.filter(l=>normalize([l.name,l.code,l.description].join(" ")).includes(normalize(search.value.trim())))){
        const b=button(choices,"",()=>{
          active=l;tab=0;highlight();openLocation(main);
          b.scrollIntoView({block:"nearest",inline:"nearest"});
        },"ul-location");
        b.dataset.code=l.code;
        mark(b,"pin");
        const label=put(b,"span",l.name);
        node(label,"ul-sub",l.code+" · Systems "+connected(l).length,"span");
      }
      if(!choices.childElementCount)node(choices,"ul-note","Δεν βρέθηκε τοποθεσία.");
      highlight();
    }
    search.oninput=filter;filter();openLocation(main);
    choices.querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  function openLocation(main){
    controller?.abort();
    const l=active,rows=connected(l);
    update(mode,l.code);
    main.replaceChildren();
    const hero=node(main,"ut-hero ul-hero");
    hero.innerHTML=`<svg class="art" viewBox="0 0 330 180" aria-hidden="true">
      <g stroke-linejoin="round"><path opacity=".45" d="M12 103 170 20l146 71-157 81Z M32 113l158-82m-105 108 157-83M61 78l146 71M115 49l147 69" stroke-dasharray="4 4"/>
      <path fill="#154369" d="m43 101 116 57 131-68-114-55-133 66v7l116 57 131-68v-7m-131 68v7"/>
      <path fill="#1e5783" d="M58 90v-18l69-35 62 30v18l-69 36-62-31Zm62 31v-18L58 72m62 31 69-36M86 58l62 30m-50 24V92l69-35"/>
      <path fill="#164467" d="M142 113v-16l83-43 50 24v16l-83 43-50-24zm50 24v-16l83-43m-83 43-50-24m33-17 49 24m-10 21v-15l-50-24"/>
      <path stroke="#66e5e9" fill="#238591" d="m177 80 46-23 45 21-45 24z"/>
      <ellipse cx="221" cy="79" rx="14" ry="6" stroke="#7cfbff"/><path fill="#68f0ec" stroke="#bcffff" d="M221 75s-22-24-22-40a22 22 0 1 1 44 0c0 16-22 40-22 40Z"/>
      <circle cx="221" cy="35" r="8" fill="#164467"/></g></svg>`;
    put(hero,"small","LOCATION   /   "+l.code);put(hero,"h3",l.name);
    if(l.description)put(hero,"p",l.description);
    const totals=["equipment","areas"].map(key=>rows.reduce((n,s)=>n+Number(links(s,l)[key]),0));
    const metrics=node(hero,"ut-metrics");
    [rows.length,...totals].forEach((n,i)=>{
      const m=node(metrics,"ul-metric");put(m,"b",n);put(m,"span",["Systems","Equipment","Areas"][i]);
    });
    const pane=node(main,"ul-pane");
    const tabs=node(pane,"ut-kinds");
    const content=node(pane,"ul-content");
    const data=new Map();
    const buttons=["Overview","Connected Systems","Equipment","Maintenance Areas"].map((label,i)=>
      button(tabs,label,()=>{tab=i;render();if(i>1)fetchItems()}));
    function render(){
      buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(tab===i)));
      content.replaceChildren();
      if(!rows.length){node(content,"ul-note","Η τοποθεσία δεν έχει εγκεκριμένες συνδέσεις. Έλεγξε το Matrix.");return}
      if(tab>1&&!totals[tab-2]){node(content,"ul-note",tab===2?"Δεν υπάρχουν ενεργά μηχανήματα.":"Δεν υπάρχουν ενεργές περιοχές συντήρησης.");return}
      for(const s of rows){
        const {equipment,areas}=links(s,l);
        if(tab===2&&!equipment||tab===3&&!areas)continue;
        const line=node(content,"ul-line");
        const top=node(line,"ul-top");
        mark(top,symbol(s));
        const title=node(top,"ul-system");
        put(title,"b",s.name);
        node(title,"ul-sub",s.code+" · "+equipment+" Equipment · "+areas+" Areas");
        button(top,"System View →",()=>showSystem(s,l.code),"ul-go");
        if(tab===1)continue;
        const details=node(line,"ul-items");
        if(!equipment&&!areas){node(details,"ul-sub","Εγκεκριμένη σύνδεση χωρίς ενεργές εγγραφές.");continue}
        const items=data.get(s.code);
        if(!items){node(details,"ul-sub",items===null?"Η λίστα δεν είναι διαθέσιμη. Επίλεξε Ανανέωση.":"Φόρτωση…");continue}
        for(const item of items){
          if(tab===2&&item.kind!=="EQUIPMENT"||tab===3&&item.kind!=="AREA")continue;
          const machine=item.kind==="EQUIPMENT";
          const b=button(details,"",()=>{
            window.openUtilityProfile({panel,row:s,item,items,systemIcon:symbol(s),icon,put,button,
              request:registry.profiles?profileRequest:null,readOnly:true});
          },"ul-item");
          b.insertAdjacentHTML("afterbegin",icon(machine?"box":"area"));
          put(b,"span",item.name);
          b.title=[item.code,item.serial_number&&"SN "+item.serial_number].filter(Boolean).join(" · ");
          b.setAttribute("aria-label","View · "+item.name+" · "+b.title);
        }
      }
    }
    let started=false;
    async function fetchItems(){
      if(started)return;
      started=true;
      const task=controller=new AbortController();
      const queue=rows.filter(s=>links(s,l).equipment||links(s,l).areas);
      async function worker(){
        while(queue.length&&!task.signal.aborted){
          const s=queue.shift(),timeout=AbortSignal.timeout(12000);
          try{
            const all=await loadAssets(AbortSignal.any([task.signal,timeout]),s.code,true);
            if(task.signal.aborted)return;
            const local=all.filter(a=>!a.archived_at&&a.location_code===l.code);
            const counts=links(s,l);
            if(local.filter(a=>a.kind==="EQUIPMENT").length!==counts.equipment||
              local.filter(a=>a.kind==="AREA").length!==counts.areas)throw Error();
            data.set(s.code,local);
          }catch{if(task.signal.aborted)return;data.set(s.code,null)}
        }
      }
      await Promise.all([worker(),worker()]);
      if(!task.signal.aborted&&tab!==1)render();
    }
    render();if(tab!==1)fetchItems();
  }
  if(!suspended)switchMode(mode);
  return {
    hide(){controller?.abort();page.replaceChildren();page.hidden=true;list.hidden=true},
    resume(){list.hidden=false;switchMode(mode)},
    dispose(){controller?.abort();page.remove();list.remove()}
  };
};
