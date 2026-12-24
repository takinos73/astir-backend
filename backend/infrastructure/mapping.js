// Admin authorization and pool selection are shared with the existing Utilities endpoints.
export const mappingSQL = `
 SELECT
   COALESCE((SELECT jsonb_agg(l ORDER BY length(code),code) FROM infrastructure.utility_locations l),'[]') AS locations,
   COALESCE((SELECT jsonb_object_agg(code,jsonb_build_object('links',links,'history',history))
     FROM infrastructure.utility_mapping),'{}') AS systems
 WHERE current_user='astir_utilities_reader' AND session_user=current_user`;
export const applyMappingSQL = "SELECT infrastructure.apply_utility_mapping($1,$2,$3::jsonb,$4) AS code";
export const manageSQL = "SELECT infrastructure.manage_utility_record($1,$2,$3::jsonb,$4) AS code";
export const iconsSQL = `SELECT code,name,description,icon,revision FROM infrastructure.utility_icons
 WHERE current_user='astir_utilities_reader' AND session_user=current_user`;
export const inventorySQL = `SELECT * FROM infrastructure.utility_inventory
 WHERE current_user='astir_utilities_reader' AND session_user=current_user AND system_code=$1
 ORDER BY archived_at NULLS FIRST,kind,length(code),code`;
const loc = value => typeof value === "string" && /^LOC-[0-9]{3,19}$/.test(value);
const list = value => Array.isArray(value) && value.every(loc) && new Set(value).size === value.length;
const text = (value,max=160) => typeof value === "string" && value.length <= max && !value.includes("\0");
const required = (value,max) => text(value,max) && !!value.trim();

export const revision = value=>typeof value==="string" && /^[0-9]{1,10}$/.test(value);
export function mappingValues(body,code,id,inventory=false) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const {op,...data}=body;
  const only = (...keys) => Object.keys(data).every(key=>keys.includes(key));
  const args=[code,op,data,"technician:"+id];
  if (inventory && ["EDIT","ARCHIVE","RESTORE"].includes(op)) {
    if (!revision(data.revision) || !text(data.code) || !/^U-[MZ]-[0-9]{3,19}$/.test(data.code)) return null;
    if (op!=="EDIT") return only("code","revision") ? args : null;
    const {code:asset,revision:version,...fields}=data;
    return mappingValues({...fields,op:asset.startsWith("U-M-")?"EQUIPMENT":"AREA"},code,id) ? args : null;
  }
  if (op==="LINKS") return only("locations","previous") && list(data.locations) && list(data.previous) ? args : null;
  if (!required(data.name) || !text(data.description ?? "",2000)) return null;
  if (op==="LOCATION") {
    if (data.code===undefined) return only("name","description") ? args : null;
    return only("code","name","description","oldName","oldDescription") && loc(data.code) &&
      required(data.oldName) && (data.oldDescription===null || text(data.oldDescription,2000)) ? args : null;
  }
  if (!loc(data.location)) return null;
  if (op==="AREA") return only("name","description","bounds","location") && required(data.bounds,2000) ? args : null;
  if (op==="EQUIPMENT" && only("name","description","location","equipmentType","maker","model","serial","area")
      && required(data.equipmentType) && [data.maker,data.model,data.serial].every(v=>v===undefined || text(v))
      && (data.area===undefined || (text(data.area) && /^U-Z-[0-9]{3,19}$/.test(data.area)))) return args;
  return null;
}

// Authoritative FK checks still run inside the write even after this snapshot.
export function mappingConflict([code,op,data],snapshot) {
  const links=snapshot.systems[code]?.links;
  if (!links) return "stale";
  if (["LOCATION","ARCHIVE","RESTORE"].includes(op)) return null;
  if (op!=="LINKS") return Object.hasOwn(links,data.location) ? null : "unapproved";
  if (Object.keys(links).length!==data.previous.length || data.previous.some(c=>!Object.hasOwn(links,c))
    || data.locations.some(c=>!snapshot.locations.some(l=>l.code===c))) return "stale";
  return Object.entries(links).some(([c,n])=>!data.locations.includes(c) && (n.equipment || n.areas)) ? "in_use" : null;
}
