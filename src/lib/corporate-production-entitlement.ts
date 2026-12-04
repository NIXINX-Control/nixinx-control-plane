import {NextRequest} from "next/server";
import {getApps,initializeApp} from "firebase-admin/app";
import {getFirestore,Timestamp,FieldValue} from "firebase-admin/firestore";
import {adminApp,db} from "@/lib/server";
import {accessDecision,suspensionEffective,tenantTimeZone,type License} from "@/lib/lifecycle";
import {installationAuthorized,parseServiceRequest,supportReference,verifyServiceToken} from "@/lib/service-entitlement";
import {corporateDecisionVersion,shouldApplyCorporateDecision} from "@/lib/corporate-decision-version";

export async function handleProductionEntitlement(req:NextRequest, mode:"mirror"|"decision"="mirror"){
 const referenceCode=supportReference();
 const reply=(allowed:boolean,status=200,decisionVersion?:string)=>Response.json({allowed,referenceCode,...(decisionVersion?{decisionVersion}:{})},{
  status,headers:{"Cache-Control":"no-store"}
 });
 if(process.env.VERCEL_ENV!=="production")return reply(false,503);
 if(!verifyServiceToken(req.headers.get("authorization"),process.env.NIXINX_CONTROL_CORPORATE_PRODUCTION_TOKEN))
  return reply(false,401);
 if(req.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return reply(false,415);
 let request;
 try{request=parseServiceRequest(await req.json());}catch{return reply(false,400);}
 const projectId=process.env.NIXINX_CONTROL_CORPORATE_FIREBASE_PROJECT_ID;
 const orgId=process.env.NIXINX_CONTROL_CORPORATE_ORG_ID;
 if(!projectId||!orgId||! /^[a-zA-Z0-9_-]{2,80}$/.test(orgId)||projectId.startsWith("nixinx-"))
  return reply(false,503);
 if(request.environment!=="production"||request.moduleId||request.siteId||
   request.tenantId!==process.env.NIXINX_CONTROL_CORPORATE_PRODUCTION_TENANT_ID||
   request.hostname!==process.env.NIXINX_CONTROL_CORPORATE_PRODUCTION_HOSTNAME)
  return reply(false,403);
 try{
  const [installation,tenant,app,license]=await db.runTransaction(tx=>tx.getAll(
   db.collection("appInstallations").doc(request.hostname),
   db.collection("tenants").doc(request.tenantId),
   db.collection("apps").doc(request.appId),
   db.collection("licenses").doc(request.tenantId+"_"+request.appId)
  ),{readOnly:true});
  const binding=installation.data();
  if(binding?.tenantId!==request.tenantId||binding?.hostname!==request.hostname||
     binding?.appId!==request.appId||binding?.environment!=="production"||
     binding?.firebaseProjectId!==projectId||binding?.orgId!==orgId)
   return reply(false,403);
  const now=new Date();
  const decisionVersion=corporateDecisionVersion(license.readTime);
  const record=license.data();
  const cutoff=Math.min(...[tenant.data()?.servicesSuspensionAt,record?.suspensionAt]
   .filter((value):value is string=>typeof value==="string").map(value=>Date.parse(value)).filter(Number.isFinite));
  const allowed=installationAuthorized(request,binding,tenant.data(),app.data())&&
   !tenant.data()?.servicesTerminatedAt&&!suspensionEffective(tenant.data()?.servicesSuspensionAt,now)&&
   record?.appId===request.appId&&record?.tenantId===request.tenantId&&
   ["active","trial","grace"].includes(record.status)&&accessDecision(record as License,now,undefined,tenantTimeZone(tenant.data()?.timeZone)).allowed;
  const expiresAt=allowed?Math.min(now.getTime()+30_000,cutoff):now.getTime();
  if(mode==="decision")return Response.json({
   allowed,referenceCode,hostname:request.hostname,tenantId:request.tenantId,
   appId:request.appId,environment:"production",firebaseProjectId:projectId,orgId,
   expiresAt:new Date(expiresAt).toISOString(),decisionVersion
  },{headers:{"Cache-Control":"no-store"}});
  const credential=adminApp.options.credential;
  if(!credential)return reply(false,503);
  const name="corporate-production-"+projectId;
  const customerApp=getApps().find(app=>app.name===name)??initializeApp({credential,projectId},name);
  const customerDb=getFirestore(customerApp);
  const ref=customerDb.doc("organizations/"+orgId+"/nixinxControl/access");
  const applied=await customerDb.runTransaction(async tx=>{
   const current=(await tx.get(ref)).data();
   if(!shouldApplyCorporateDecision(current,{active:allowed,decisionVersion})){
    const expiry=current?.expiresAt;
    return {allowed:current?.active===true&&current.appId===request.appId&&
     current.environment==="production"&&expiry instanceof Timestamp&&expiry.toMillis()>Date.now(),
     decisionVersion:current?.decisionVersion as string};
   }
   tx.set(ref,{
    active:allowed,appId:request.appId,environment:"production",decisionVersion,
    expiresAt:Timestamp.fromMillis(expiresAt),updatedAt:FieldValue.serverTimestamp()
   });
   return {allowed,decisionVersion};
  });
  return reply(applied.allowed,200,applied.decisionVersion);
 }catch{
  console.error("corporate_production_entitlement_unavailable",{referenceCode});
  return reply(false,503);
 }
}
