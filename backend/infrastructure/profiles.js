import {revision} from "./mapping.js";

export const profileSQL = `SELECT revision,version,installed,state,specs,photo
 FROM infrastructure.utility_profiles WHERE system_code=$1 AND code=$2
 AND current_user='astir_utilities_reader' AND session_user=current_user`;
export const saveProfileSQL = "SELECT infrastructure.save_utility_profile($1,$2,$3::jsonb,$4) AS version";

export function validProfile(data,code){
  if(!data || typeof data!=="object" || Array.isArray(data))return false;
  const {revision:v,version,installed,state,specs,photo,...extra}=data;
  if(Object.keys(extra).length||!revision(v)||!Number.isSafeInteger(version)||version<0)return false;
  if(typeof specs!=="string"||specs.length>4000||specs.includes("\0"))return false;
  if(![null,"ACTIVE","IDLE","OUT_OF_SERVICE"].includes(state))return false;
  if(code.startsWith("U-Z-")&&(state!==null||installed!==null))return false;
  if(installed!==null){
    if(typeof installed!=="string"||!/^[1-9]\d{3}-\d\d-\d\d$/.test(installed))return false;
    const date=new Date(installed);
    if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==installed)return false;
  }
  if(photo!=null){
    if(typeof photo!=="string"||photo.length>477868)return false;
    const bytes=Buffer.from(photo,"base64");
    if(bytes.length>358400||bytes.toString("base64")!==photo||
       bytes.subarray(0,3).toString("hex")!=="ffd8ff"||bytes.subarray(-2).toString("hex")!=="ffd9")return false;
  }
  return true;
}
