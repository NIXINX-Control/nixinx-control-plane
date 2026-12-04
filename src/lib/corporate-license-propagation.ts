import "server-only";
import {isCorporateDecisionVersion} from "@/lib/corporate-decision-version";

type PauseTarget={id:string;tenantId:string;appId:string};
type Environment=Record<string,string|undefined>;
export type CorporatePropagation={
 status:"propagated"|"pending";
 reason?:string;
 decisionVersion?:string;
};
const pending=(reason:string):CorporatePropagation=>({status:"pending",reason});

export async function propagateCorporatePause(
 target:PauseTarget,
 readInstallation:(hostname:string)=>Promise<Record<string,unknown>|undefined>,
 environment:Environment=process.env,
 fetcher:typeof fetch=fetch
):Promise<CorporatePropagation>{
 try{
  const hostname=environment.NIXINX_CONTROL_CORPORATE_PRODUCTION_HOSTNAME;
  const tenantId=environment.NIXINX_CONTROL_CORPORATE_PRODUCTION_TENANT_ID;
  const projectId=environment.NIXINX_CONTROL_CORPORATE_FIREBASE_PROJECT_ID;
  const orgId=environment.NIXINX_CONTROL_CORPORATE_ORG_ID;
  if(environment.VERCEL_ENV!=="production"||target.appId!=="corporate"||
     !tenantId||target.tenantId!==tenantId||target.id!==tenantId+"_corporate"||
     hostname!=="nelcy.corporate.nixinx.app"||projectId!=="nelcy-corporate-group"||
     !orgId||! /^[a-zA-Z0-9_-]{2,80}$/.test(orgId))return pending("CORPORATE_SCOPE_UNVERIFIED");

  const origin=environment.NIXINX_CONTROL_CORPORATE_LEASE_WRITER_URL?.trim();
  const token=environment.NIXINX_CONTROL_CORPORATE_PRODUCTION_TOKEN;
  if(!origin||!token||token.length<32)return pending("CORPORATE_WRITER_UNCONFIGURED");
  const url=new URL(origin);
  if(url.origin!==origin||url.protocol!=="https:"||
     !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z][a-z0-9-]{0,62})?\.run\.app$/.test(url.hostname))
   return pending("CORPORATE_WRITER_URL_INVALID");

  const binding=await readInstallation(hostname);
  if(binding?.tenantId!==tenantId||binding?.appId!=="corporate"||binding?.hostname!==hostname||
     binding?.environment!=="production"||binding?.firebaseProjectId!==projectId||
     binding?.orgId!==orgId||binding?.verified!==true)return pending("CORPORATE_INSTALLATION_UNVERIFIED");

  // The writer fetches a fresh decision after the license transaction commits.
  // No caller-supplied project, decision or credentials cross this boundary.
  const response=await fetcher(new URL("/reconcile",origin),{
   method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15_000),
   headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:"{}"
  });
  if(!response.ok)return pending("CORPORATE_WRITER_UNAVAILABLE");
  const body=await response.json() as {allowed?:unknown;decisionVersion?:unknown};
  if(body?.allowed!==false||!isCorporateDecisionVersion(body?.decisionVersion))
   return pending("CORPORATE_REVOCATION_UNCONFIRMED");
  return {status:"propagated",decisionVersion:body.decisionVersion};
 }catch{
  return pending("CORPORATE_PROPAGATION_UNAVAILABLE");
 }
}
