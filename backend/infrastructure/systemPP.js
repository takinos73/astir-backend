import {randomUUID} from "node:crypto";

// Private objects. Never accept a storage key from the HTTP client.
export function documentStore(env){
  let client;
  const Bucket=env.R2_BUCKET;
  const ready=!!(Bucket&&env.R2_ACCOUNT_ID&&env.R2_ACCESS_KEY_ID&&env.R2_SECRET_ACCESS_KEY);
  async function send(command,doc,extra={}){
    if(!ready||!/^[a-f0-9-]{36}$/.test(doc.key))throw Error("Storage unavailable");
    const sdk=await import("@aws-sdk/client-s3");
    client??=new sdk.S3Client({region:env.R2_REGION||"auto",endpoint:"https://"+env.R2_ACCOUNT_ID+".r2.cloudflarestorage.com",
      credentials:{accessKeyId:env.R2_ACCESS_KEY_ID,secretAccessKey:env.R2_SECRET_ACCESS_KEY}});
    return client.send(new sdk[command]({Bucket,Key:"utilities/system-pp/"+doc.key+".pdf",...extra}),{abortSignal:AbortSignal.timeout(12000)});
  }
  return {ready,
    upload:(doc,Body)=>send("PutObjectCommand",doc,{Body,ContentType:"application/pdf",ContentDisposition:"attachment"}),
    remove:doc=>send("DeleteObjectCommand",doc),
    async read(doc){return Buffer.from(await (await send("GetObjectCommand",doc)).Body.transformToByteArray())}
  };
}

export async function uploadVisit(store,values,save){
  const {pdf,filename,...fields}=values[2];
  const bytes=Buffer.from(pdf,"base64");
  if(bytes.length>8388608||bytes.toString("base64")!==pdf||bytes.subarray(0,5).toString()!=="%PDF-"||
     !bytes.subarray(-1024).includes("%%EOF"))throw Object.assign(Error("Invalid PDF"),{code:"22023"});
  const document={key:randomUUID(),filename,size:bytes.length};
  await store.upload(document,bytes);
  values[2]={...fields,document};
  try{return await save()}
  catch(error){
    // Remove only after a definite SQL refusal. A network timeout can follow a commit.
    if(["P5201","22023","23514","42501"].includes(error.code))await store.remove(document).catch(()=>{});
    throw error;
  }
}

export const fileSQL=`
 SELECT steps->0->'document' AS doc FROM (
 SELECT steps,cycle FROM infrastructure.utility_preventive WHERE code=$1 AND system_code=$1 AND id=$2
 UNION ALL SELECT steps,cycle FROM infrastructure.utility_visits WHERE code=$1 AND system_code=$1 AND id=$2
 ) x WHERE cycle=$3 AND current_user='astir_utilities_reader' AND session_user=current_user`;
export const areasSQL=`SELECT code,name,location_name FROM infrastructure.utility_inventory
 WHERE system_code=$1 AND kind='AREA' AND archived_at IS NULL ORDER BY code`;
