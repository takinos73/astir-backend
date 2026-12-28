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
