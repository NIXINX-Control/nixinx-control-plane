import {createRemoteJWKSet,jwtVerify} from "jose";
import {getApps,initializeApp} from "firebase-admin/app";
import {getAuth} from "firebase-admin/auth";
import {getFirestore} from "firebase-admin/firestore";
import {adminApp} from "@/lib/server";
import {workloadMatches} from "@/lib/runtime-access";
import {CENTRAL_PROJECT,parseGovernanceScope,technicalClaims,technicalUid} from "@/lib/route-governance";
import {readGovernanceBinding} from "@/lib/route-governance-service";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const teamSlug="nixinx-projects",teamId="team_7GCW65202sW0sdYEgH3LDeFE";
const issuer="https://oidc.vercel.com/"+teamSlug;
const keys=createRemoteJWKSet(new URL(issuer+"/.well-known/jwks"),{timeoutDuration:3000});
function reply(body:object,status=200){return Response.json(body,{status,headers:{"Cache-Control":"private, no-store","Pragma":"no-cache"}});}
export async function POST(request:Request){
 const denied={error:"GOVERNANCE_UNAVAILABLE"};
 // Candidate explicitly disabled by default; never activate from a merge alone.
 if(process.env.VERCEL_ENV!=="production"||process.env.NIXINX_ROUTE_GOVERNANCE_ENABLED!=="true")return reply(denied,503);
 const authorization=request.headers.get("authorization");
 if(!authorization?.startsWith("Bearer ")||authorization.length>8192)return reply(denied,401);
 if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return reply(denied,415);
 let claims;
 try{
  ({payload:claims}=await jwtVerify(authorization.slice(7),keys,{issuer,audience:"https://vercel.com/"+teamSlug,algorithms:["RS256"],requiredClaims:["exp","iat","sub","owner_id","project_id"]}));
  if(claims.owner_id!==teamId)return reply(denied,403);
 }catch{return reply(denied,401);}
 let scope;
 try{
  const reader=request.body?.getReader();if(!reader)throw Error("BODY");
  const chunks:Uint8Array[]=[];let bytes=0;
  try{for(;;){const r=await reader.read();if(r.done)break;bytes+=r.value.byteLength;if(bytes>4096){await reader.cancel();throw Error("SIZE");}chunks.push(r.value);}}finally{reader.releaseLock();}
  scope=parseGovernanceScope(JSON.parse(Buffer.concat(chunks).toString("utf8")));
 }catch{return reply(denied,400);}
 try{
  const apiKey=process.env.NEXT_PUBLIC_FIREBASE_API_KEY,appId=process.env.NEXT_PUBLIC_FIREBASE_APP_ID;
  if(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!==CENTRAL_PROJECT||process.env.FIREBASE_PROJECT_ID!==CENTRAL_PROJECT||!apiKey||!appId||!adminApp.options.credential)return reply(denied,503);
  // Reuse Control's existing credential, pin central project explicitly, no per-client credentials.
  const name="nixinx-route-governance-central";
  const central=getApps().find(a=>a.name===name)??initializeApp({projectId:CENTRAL_PROJECT,credential:adminApp.options.credential},name);
  if(central.options.projectId!==CENTRAL_PROJECT)return reply(denied,503);
  const db=getFirestore(central);
  const binding=await db.runTransaction(tx=>readGovernanceBinding(tx,db,scope),{readOnly:true});
  if(!binding||!workloadMatches(scope.productId,binding.workload,claims,teamSlug,teamId))return reply(denied,403);
  const uid=technicalUid(scope);
  // Identity is for listening, not a commercial grant. Suspended installations must still listen.
  const customToken=await getAuth(central).createCustomToken(uid,technicalClaims(scope));
  return reply({schemaVersion:1,scope,firebase:{projectId:CENTRAL_PROJECT,apiKey,appId},customToken});
 }catch{return reply(denied,503);}
}
