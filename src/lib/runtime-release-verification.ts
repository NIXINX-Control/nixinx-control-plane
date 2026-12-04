import type {RuntimeScope} from "./runtime-access";
import {
 prepareRuntimeInstallation,runtimeDigest,runtimeMarker,runtimeObject,scopeMatches,
 type RuntimeEntry,type RuntimeInstallationSnapshot,type RuntimeProductObservation,type RuntimeRecord,
} from "./runtime-installation-plan";

export const RUNTIME_RELEASE_OPERATION="VERIFY_RUNTIME_RELEASE_V1" as const;
type ModuleVerificationUpdate={id:string;data:{status:"active";verified:true;verifiedCommit:string;verifiedDeploymentId:string}};

/** Verifies product code only. Installation, data authorization and licenses are never promoted here. */
export function prepareRuntimeReleaseVerification(scope:RuntimeScope,observation:RuntimeProductObservation,snapshot:RuntimeInstallationSnapshot){
 const registration=prepareRuntimeInstallation(scope,observation,snapshot);
 const problems=[...registration.problems];
 const add=(reason:string)=>{if(!problems.includes(reason))problems.push(reason);};
 if(!registration.alreadyRegistered)add("INACTIVE_REGISTRATION_REQUIRED");
 const installation=snapshot.installation;
 if(!runtimeMarker(installation)||!scopeMatches(installation,scope)||installation?.status!=="draft"||
  installation.verified!==false||installation.dataAuthorizationVerified!==false||installation.accessMode!=="individual")
  add("INSTALLATION_NOT_INACTIVE");
 const storedRelease=installation?.release;
 if(!runtimeObject(storedRelease)||storedRelease.sourceCommit!==observation.release.sourceCommit||
  storedRelease.deploymentId!==observation.release.deploymentId)add("REGISTERED_RELEASE_CHANGED");
 if(observation.manifest.modules.length===0)add("MODULE_MANIFEST_EMPTY");
 const updates:ModuleVerificationUpdate[]=[];
 let verifiedCount=0;
 for(const declared of observation.manifest.modules){
  const id=scope.appId+"."+declared.id;
  const entries=snapshot.modules.filter(entry=>entry.id===id);
  const current=entries[0]?.data;
  if(entries.length!==1||!current||current.appId!==scope.appId||current.moduleId!==declared.id||current.name!==declared.name){
   add("MODULE_CATALOG_MISMATCH");continue;
  }
  if(current.status==="active"&&current.verified===true){
   if(current.verifiedCommit===observation.release.sourceCommit&&current.verifiedDeploymentId===observation.release.deploymentId)verifiedCount++;
   else add("MODULE_VERIFIED_RELEASE_CHANGED");
  }else if(current.status==="draft"&&current.verified===false){
   // Historical verification is not erased or reactivated by registration.
   if(current.verifiedCommit!==undefined||current.verifiedDeploymentId!==undefined){add("MODULE_VERIFICATION_REQUIRES_RECONCILIATION");continue;}
   updates.push({id,data:{status:"active",verified:true,verifiedCommit:observation.release.sourceCommit,verifiedDeploymentId:observation.release.deploymentId}});
  }else add("MODULE_STATE_CHANGED");
 }
 const canVerifyRelease=problems.length===0;
 return {canVerifyRelease,confirmationDigest:runtimeDigest({operation:RUNTIME_RELEASE_OPERATION,scope,observation,snapshot,problems}),
  problems,alreadyVerified:canVerifyRelease&&verifiedCount===observation.manifest.modules.length,
  mutation:{moduleUpdates:canVerifyRelease?updates:[]}};
}

/** A receipt is scoped to one registered hostname and one immutable product release. */
export function runtimeReleaseVerificationId(scope:RuntimeScope,observation:RuntimeProductObservation):string{
 return runtimeDigest({operation:RUNTIME_RELEASE_OPERATION,scope,product:observation.product,release:observation.release});
}
export function runtimeReleaseModuleDigest(modules:RuntimeEntry[]):string{
 return runtimeDigest([...modules].sort((a,b)=>a.id.localeCompare(b.id)));
}
export function runtimeReleaseReceiptMatches(receipt:RuntimeRecord|undefined,scope:RuntimeScope,observation:RuntimeProductObservation,modules:RuntimeEntry[]):boolean{
 return Boolean(receipt&&runtimeMarker(receipt)&&scopeMatches(receipt,scope)&&receipt.operation===RUNTIME_RELEASE_OPERATION&&
  receipt.observationDigest===runtimeDigest(observation)&&receipt.moduleStateDigest===runtimeReleaseModuleDigest(modules)&&
  typeof receipt.confirmationDigest==="string"&&/^[a-f0-9]{64}$/.test(receipt.confirmationDigest));
}
