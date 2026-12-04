import {createRemoteJWKSet,jwtVerify} from "jose";
import {db} from "@/lib/server";
import {parseRuntimeRequest,workloadMatches,evaluateRuntimeAccess,timestampVersion} from "@/lib/runtime-access";
import {appModuleDocId} from "@/lib/catalog";
export const runtime="nodejs";
export const dynamic="force-dynamic";
// Team-wide trust anchor; individual product identities are approved in runtimeWorkloads.
// No Firebase configuration, writer endpoints, or client credentials enter this route.
const teamSlug="nixinx-projects";
const teamId="team_7GCW65202sW0sdYEgH3LDeFE";
const issuer="https://oidc.vercel.com/"+teamSlug;
const keys=createRemoteJWKSet(new URL(issuer+"/.well-known/jwks"),{timeoutDuration:3000});
function reply(body:object,status=200){return Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});}
export async function POST(request:Request){
 const closed={allowed:false};
 if(process.env.VERCEL_ENV!=="production")return reply(closed,503);
 const auth=request.headers.get("authorization");
 if(!auth?.startsWith("Bearer ")||auth.length>8192)return reply(closed,401);
 if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return reply(closed,415);
 let claims;
 try {
  ({payload:claims}=await jwtVerify(auth.slice(7),keys,{issuer,audience:"https://vercel.com/"+teamSlug,
    algorithms:["RS256"],requiredClaims:["exp","iat","sub","owner_id","project_id"]}));
  if(claims.owner_id!==teamId)return reply(closed,403);
 }catch{return reply(closed,401);}
 let input;
 try{
  const reader=request.body?.getReader();if(!reader)throw Error("BODY");
  const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;
    if(size>4096){await reader.cancel();throw Error("SIZE");}chunks.push(r.value);}}finally{reader.releaseLock();}
  input=parseRuntimeRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
 }catch{return reply(closed,400);}
 const s=input.scope;
 try {
  const result=await db.runTransaction(async tx=>{
   const refs=[db.collection("runtimeWorkloads").doc(s.appId),db.collection("appInstallations").doc(s.hostname),
     db.collection("tenants").doc(s.tenantId),db.collection("apps").doc(s.appId),
     db.collection("licenses").doc(s.tenantId+"_"+s.appId)];
   if(input.moduleId)refs.push(db.collection("appModules").doc(appModuleDocId(s.appId,input.moduleId)));
   const snaps=await tx.getAll(...refs);
   const [workload,installation,tenant,app,license,module]=snaps.map(x=>x.data());
   if(!workloadMatches(s.appId,workload,claims,teamSlug,teamId))return null;
   // All policy inputs are from the same transaction snapshot. The caller never writes policy.
   const readAt=snaps[0].readTime.toMillis();
   const version=Math.max(...snaps.map(x=>x.updateTime?timestampVersion(x.updateTime):0));
   return evaluateRuntimeAccess(input,{installation,tenant,app,license,module},Math.floor(readAt),version);
  },{readOnly:true});
  if(!result)return reply(closed,403);
  if(result.allowed&&result.expiresAtMs<=Date.now())return reply(closed,503);
  return reply(result);
 }catch{return reply(closed,503);}
}
