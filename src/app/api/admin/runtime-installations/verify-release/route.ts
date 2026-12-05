import type {NextRequest} from "next/server";
import {ApiError,db,fail,ok,superadminUser} from "@/lib/server";
import {loadRuntimeProductObservation,readRuntimeInstallationBody,readRuntimeInstallationSnapshot} from "@/lib/runtime-installation-service";
import {prepareRouteDeclarationEvidence} from "@/lib/route-governance-declarations";
import {registeredScopeMatches} from "@/lib/route-governance";
import {RUNTIME_PROTOCOL,runtimeDigest} from "@/lib/runtime-installation-plan";
import {
 prepareRuntimeReleaseVerification,RUNTIME_RELEASE_OPERATION,runtimeReleaseModuleDigest,
 runtimeReleaseReceiptMatches,runtimeReleaseVerificationId,
} from "@/lib/runtime-release-verification";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:NextRequest){
 try{
  if(process.env.VERCEL_ENV!=="production")throw new ApiError(503,"CONTROL_NON_PRODUCTION_DISABLED");
  const actor=await superadminUser(request);
  const input=await readRuntimeInstallationBody(request,"apply");
  // All provider reads are fresh, server-derived and complete before any write.
  const observation=await loadRuntimeProductObservation(input.scope);
  const {appId,...installationScope}=input.scope;
  const governanceScope={...installationScope,productId:appId,siteId:null};
  const routeDeclarations=Object.hasOwn(observation.manifest,"routeGovernance")
   ? prepareRouteDeclarationEvidence(governanceScope,observation)
   : undefined;
  const evidenceMatches=(receipt:Record<string,unknown>|undefined)=>
   routeDeclarations===undefined ? receipt?.routeDeclarations===undefined :
    receipt?.routeDeclarations!==undefined&&runtimeDigest(receipt.routeDeclarations)===runtimeDigest(routeDeclarations);
  const receiptId=runtimeReleaseVerificationId(input.scope,observation);
  const receiptRef=db.collection("runtimeReleaseVerifications").doc(receiptId);
  const result=await db.runTransaction(async tx=>{
   const [snapshot,saved]=await Promise.all([
    readRuntimeInstallationSnapshot(tx,input.scope,observation),tx.get(receiptRef),
   ]);
   const plan=prepareRuntimeReleaseVerification(input.scope,observation,snapshot);
   if(!plan.canVerifyRelease)throw new ApiError(409,"Release verification blocked: "+plan.problems.join(", "));
   if(routeDeclarations&&!registeredScopeMatches(snapshot.installation,governanceScope))throw new ApiError(409,"Route declaration installation scope changed");
   if(saved.exists){
    const receipt=saved.data();
    // Exact replay is safe only while every observed module still equals the committed result.
    // A new PLAN cannot repurpose an old receipt to reset a retired or changed module.
    if(!evidenceMatches(receipt)||!plan.alreadyVerified||!runtimeReleaseReceiptMatches(receipt,input.scope,observation,snapshot.modules)||
     (input.confirmationDigest!==receipt?.confirmationDigest&&input.confirmationDigest!==plan.confirmationDigest))
     throw new ApiError(409,"Verification receipt or state changed; reconciliation required");
    return {status:"ALREADY_VERIFIED" as const,modulesUpdated:0,writes:0};
   }
   if(plan.confirmationDigest!==input.confirmationDigest)throw new ApiError(409,"Plan changed; generate a new plan");
   const at=new Date().toISOString();
   const updates=new Map(plan.mutation.moduleUpdates.map(module=>[module.id,{...module.data,updatedAt:at}]));
   const resultingModules=snapshot.modules.map(module=>({id:module.id,data:{...module.data,...updates.get(module.id)}}));
   for(const [id,data] of updates)tx.update(db.collection("appModules").doc(id),data);
   tx.create(receiptRef,{schemaVersion:1,runtimeProtocol:RUNTIME_PROTOCOL,operation:RUNTIME_RELEASE_OPERATION,...input.scope,
    ...(routeDeclarations?{routeDeclarations}:{}),
    observationDigest:runtimeDigest(observation),moduleStateDigest:runtimeReleaseModuleDigest(resultingModules),
    confirmationDigest:input.confirmationDigest,sourceCommit:observation.release.sourceCommit,deploymentId:observation.release.deploymentId,
    moduleIds:observation.manifest.modules.map(module=>module.id),actor,createdAt:at});
   tx.create(db.collection("audit").doc(),{actor,action:"VERIFY_RUNTIME_RELEASE_MODULES",operation:RUNTIME_RELEASE_OPERATION,
    target:input.scope.hostname,scope:input.scope,receiptId,sourceCommit:observation.release.sourceCommit,
    deploymentId:observation.release.deploymentId,moduleIds:observation.manifest.modules.map(module=>module.id),
    updatedModuleIds:[...updates.keys()],confirmationDigest:input.confirmationDigest,at});
   return {status:plan.alreadyVerified?"ALREADY_VERIFIED" as const:"RELEASE_VERIFIED" as const,modulesUpdated:updates.size,writes:updates.size+2};
  });
  // This verifies the committed state. Failure is reported as uncertain readback, never as rollback.
  const checked=await db.runTransaction(async tx=>{
   const [snapshot,saved]=await Promise.all([
    readRuntimeInstallationSnapshot(tx,input.scope,observation),tx.get(receiptRef),
   ]);
   const plan=prepareRuntimeReleaseVerification(input.scope,observation,snapshot);
   return (!routeDeclarations||registeredScopeMatches(snapshot.installation,governanceScope))&&evidenceMatches(saved.data())&&plan.canVerifyRelease&&plan.alreadyVerified&&runtimeReleaseReceiptMatches(saved.data(),input.scope,observation,snapshot.modules);
  },{readOnly:true});
  if(!checked)throw new ApiError(409,"Verification readback changed; generate a new plan before retrying");
  return ok({...result,scope:input.scope,sourceCommit:observation.release.sourceCommit,deploymentId:observation.release.deploymentId,
   readbackVerified:true,technicalReady:false,commercialAuthorized:false,dataAuthorizationVerified:false,installationActivated:false});
 }catch(error){return fail(error);}
}
