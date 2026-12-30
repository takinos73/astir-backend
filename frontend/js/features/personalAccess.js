// Passwords and one-time codes stay in the open form only.
document.addEventListener("DOMContentLoaded",async()=>{
  const el=id=>document.getElementById(id);
  const list=el("loginTechnician"),manage=el("manageAccess"),recovery=el("useRecovery");
  let config;
  try{
    const response=await fetch(API+"/auth/personal/status",{cache:"no-store",redirect:"error"});
    if(!response.ok)return;
    config=await response.json();
  }catch{return}
  if(!config?.enabled)return;
  const isOwner=()=>window.currentUserRole==="admin"&&Number(localStorage.getItem(TECHNICIAN_ID_STORAGE_KEY))===config.owner;
  const sync=()=>{
    if(recovery.checked)el("loginPassword").value="";
    manage.hidden=!isOwner();
    el("recoveryOption").hidden=Number(list.value)!==config.owner;
    recovery.checked=false;
    el("loginPassword").placeholder="Access code";
  };
  recovery.onchange=()=>{
    el("loginPassword").type="password";
    el("loginPassword").value="";
    el("loginPassword").placeholder=recovery.checked?"Κλειδί ανάκτησης Admin":"Access code";
    el("loginPassword").focus();
  };
  list.addEventListener("change",sync);
  new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:["data-role"]});
  sync();
  el("personalOptions").hidden=false;
  el("activateAccess").onclick=()=>open(false);
  manage.onclick=()=>open(true);

  function open(issue){
    if(issue&&!isOwner())return;
    if(!issue&&!Number(list.value))return alert("Επίλεξε πρώτα το όνομά σου.");
    const dialog=document.createElement("dialog");
    dialog.id="accessDialog";
    dialog.setAttribute("aria-labelledby","accessTitle");
    dialog.innerHTML=`<h2 id="accessTitle"></h2><form>
      <label>Χρήστης<select name="target" required></select></label>
      <p class="access-info"></p>
      <label><span></span><input name="proof" type="password" maxlength="512" required autocomplete="off"></label>
      <div class="access-fields"></div><p role="alert"></p>
      <div class="access-actions"><button type="button">Ακύρωση</button><button type="submit"></button></div>
    </form>`;
    document.body.append(dialog);
    const form=dialog.querySelector("form"),{target,proof}=form.elements;
    const message=form.querySelector("[role=alert]"),hint=form.querySelector(".access-info");
    const submit=form.querySelector("[type=submit]");
    target.replaceChildren(...Array.from(list.childNodes,n=>n.cloneNode(true)));
    target.value=issue?String(config.owner):list.value;
    target.disabled=!issue;
    el("accessTitle").textContent=issue?"Διαχείριση κωδικών":"Προσωπικός κωδικός";
    submit.textContent=issue?"Έκδοση κωδικού":"Ενεργοποίηση";
    form.querySelector("[type=button]").onclick=()=>dialog.close();
    if(!issue)form.querySelector(".access-fields").innerHTML=`
      <label>Νέος προσωπικός κωδικός<input name="secret" type="password" minlength="9" maxlength="512" required autocomplete="new-password" aria-describedby="passwordRules"></label>
      <ul id="passwordRules" aria-live="polite">
        <li>9+ χαρακτήρες</li><li>1 κεφαλαίο</li>
        <li>1 ψηφίο</li><li>1 σύμβολο</li>
      </ul>
      <label>Επιβεβαίωση<input name="repeat" type="password" required autocomplete="new-password"></label>`;
    function checkPassword(){
      const value=form.elements.secret.value;
      const checks=[[...value.trim()].length>=9,/\p{Lu}/u.test(value),
        /\p{Nd}/u.test(value),/[\p{P}\p{S}]/u.test(value)];
      form.querySelectorAll("#passwordRules li").forEach((item,i)=>{
        item.classList.toggle("passed",checks[i]);
      });
      return checks.every(Boolean);
    }
    if(!issue)form.elements.secret.oninput=()=>{
      checkPassword();
      message.textContent="";
    };
    target.onchange=()=>{
      proof.value="";message.textContent="";
      const self=Number(target.value)===config.owner;
      form.querySelector("label span").textContent=!issue?"Κωδικός μίας χρήσης":self?"Κλειδί ανάκτησης Admin":"Ο προσωπικός σου κωδικός Admin";
      hint.textContent=!issue?"Διάλεξε διαφορετικό κωδικό από τον κοινό. Τα κενά στην αρχή και στο τέλος δεν μετρούν στο μήκος.":
        "Για πρώτη ενεργοποίηση ο κοινός κωδικός ισχύει μέχρι την αλλαγή. Για επαναφορά, ο προηγούμενος προσωπικός κωδικός και οι συνεδρίες Utilities ακυρώνονται αμέσως.";
    };
    target.onchange();
    dialog.onclose=()=>{form.reset();dialog.remove()};
    dialog.oncancel=e=>{if(form.inert)e.preventDefault()};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(form.inert||!dialog.open||(issue&&!isOwner()))return;
      const id=Number(target.value);
      if(!id)return;
      if(!issue&&!checkPassword()){
        message.textContent="Συμπλήρωσε όλες τις απαιτήσεις του νέου κωδικού.";
        form.elements.secret.focus();
        return;
      }
      if(!issue&&form.elements.secret.value!==form.elements.repeat.value){
        message.textContent="Οι κωδικοί δεν συμφωνούν.";return;
      }
      if(issue&&!confirm("Έκδοση για "+target.selectedOptions[0].textContent+" (#"+id+"); Θα ακυρωθεί τυχόν προηγούμενος προσωπικός κωδικός."))return;
      form.inert=true;
      message.textContent="Έλεγχος…";
      try{
        const response=await fetch(API+"/auth/personal/"+(issue?"issue":"activate"),{
          method:"POST",redirect:"error",cache:"no-store",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({technician_id:id,password:issue?proof.value:form.elements.secret.value,
            ...(!issue?{token:proof.value.trim()}:{})})
        });
        if(!response.ok){
          message.textContent=response.status===429?"Δοκίμασε ξανά σε ένα λεπτό.":response.status===503?
            "Η υπηρεσία δεν είναι διαθέσιμη.":issue?"Έλεγξε τον λογαριασμό και το αποδεικτικό Admin.":
            "Έλεγξε τον κωδικό ενεργοποίησης, τη λήξη του και τον νέο κωδικό.";
          return;
        }
        const data=await response.json();
        if(!data.success||(issue&&!data.token))throw Error();
        const name=target.selectedOptions[0].textContent;
        form.reset();
        form.replaceChildren();
        const text=document.createElement("p");
        text.textContent=issue?name+" · Παράδωσε ιδιωτικά τον κωδικό. Ισχύει για 30 λεπτά και εμφανίζεται μία φορά.":
          "Η ενεργοποίηση ολοκληρώθηκε. Συνδέσου με τον νέο προσωπικό κωδικό.";
        form.append(text);
        if(issue){
          const token=document.createElement("code");token.textContent=data.token;form.append(token);
        }else{
          el("loginPassword").value="";sync();
        }
        const close=document.createElement("button");close.type="button";close.textContent="Κλείσιμο";
        close.onclick=()=>dialog.close();form.append(close);
      }catch{message.textContent="Η ενέργεια δεν επιβεβαιώθηκε. Έλεγξε τη σύνδεση πριν επαναλάβεις."}
      finally{form.inert=false}
    };
    dialog.showModal();
  }
});
