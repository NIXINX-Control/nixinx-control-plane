import {createHash} from "node:crypto";
import {parseRuntimeRequest,type RuntimeScope} from "./runtime-access";
import {parseProductDiscoveryInput,parseProductManifest} from "./product-discovery";

export const RUNTIME_PROTOCOL="nixinx-runtime-v1" as const;
export type RuntimeRecord=Record<string,unknown>;
export type RuntimeEntry={id:string;data:RuntimeRecord};
export type RuntimeProductObservation={
 product:{appId:string;name:string;repository:string;vercelProjectId:string;projectName:string};
 release:{sourceCommit:string;deploymentId:string;hostname:string};
 manifest:ReturnType<typeof parseProductManifest>;
};
export type RuntimeInstallationSnapshot={
 tenant:RuntimeRecord|undefined;app:RuntimeRecord|undefined;installation:RuntimeRecord|undefined;
 workload:RuntimeRecord|undefined;reservation:RuntimeRecord|undefined;modules:RuntimeEntry[];
 installationMatches:RuntimeEntry[];existingAppInstallations:RuntimeEntry[];projectApps:RuntimeEntry[];projectWorkloads:RuntimeEntry[];
};
export function runtimeObject(value:unknown):value is RuntimeRecord{
 return Boolean(value&&typeof value==="object"&&!Array.isArray(value));
}
export function scopeMatches(record:RuntimeRecord|undefined,scope:RuntimeScope):boolean{
 return Boolean(record&&Object.entries(scope).every(([key,value])=>record[key]===value));
}
export function runtimeMarker(record:RuntimeRecord|undefined):boolean{
 return record?.schemaVersion===1&&record.runtimeProtocol===RUNTIME_PROTOCOL;
}
export function installationReservationId(installationId:string):string{
 return createHash("sha256").update(installationId).digest("hex");
}
function stable(value:unknown):string{
 if(Array.isArray(value))return "["+value.map(stable).join(",")+"]";
 if(runtimeObject(value))return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stable(value[key])).join(",")+"}";
 return JSON.stringify(value)??"null";
}
export function runtimeDigest(value:unknown):string{return createHash("sha256").update(stable(value)).digest("hex");}
export function trustedRuntimeProductInput(appId:string,app:RuntimeRecord|undefined){
 if(app?.status!=="active"||!runtimeObject(app.provisioning))throw Error("PRODUCT_REGISTRATION_REQUIRED");
 return parseProductDiscoveryInput({appId,repository:app.provisioning.repository,vercelProjectId:app.provisioning.vercelProjectId});
}
export function parseRuntimeInstallationInput(value:unknown,apply=false):{scope:RuntimeScope;confirmationDigest?:string}{
 if(!runtimeObject(value)||Object.keys(value).some(key=>key!=="scope"&&!(apply&&key==="confirmationDigest"))||
  (apply&&(typeof value.confirmationDigest!=="string"||!/^[a-f0-9]{64}$/.test(value.confirmationDigest))))throw Error("INVALID_RUNTIME_INSTALLATION_INPUT");
 const {scope}=parseRuntimeRequest({scope:value.scope});
 return {scope,...(apply?{confirmationDigest:value.confirmationDigest as string}:{})};
}

/** Plans only Control governance metadata. No tenant configuration or data is accepted or returned. */
export function prepareRuntimeInstallation(scope:RuntimeScope,observation:RuntimeProductObservation,s:RuntimeInstallationSnapshot){
 const problems:string[]=[];
 const add=(reason:string)=>{if(!problems.includes(reason))problems.push(reason);};
 const {product,release,manifest}=observation;
 const contract=(manifest as unknown as RuntimeRecord).runtimeContract;
 if(!runtimeObject(contract)||contract.schemaVersion!==1||contract.protocol!==RUNTIME_PROTOCOL||contract.registration!=="governance-only")add("RUNTIME_CONTRACT_NOT_DECLARED");
 if(s.tenant?.status!=="active"||s.tenant.servicesTerminatedAt)add("TENANT_NOT_ACTIVE");
 let trusted:ReturnType<typeof trustedRuntimeProductInput>|undefined;
 try{trusted=trustedRuntimeProductInput(scope.appId,s.app);}catch{add("PRODUCT_REGISTRATION_REQUIRED");}
 if(!trusted||trusted.repository!==product.repository||trusted.vercelProjectId!==product.vercelProjectId||product.appId!==scope.appId)
  add("PRODUCT_BINDING_CHANGED");
 if(release.hostname!==scope.hostname||!/^dpl_[A-Za-z0-9]{8,80}$/.test(release.deploymentId)||!/^[a-f0-9]{40}$/.test(release.sourceCommit)||
  !/^[a-z0-9][a-z0-9-]{0,99}$/.test(product.projectName))add("PRODUCTION_RELEASE_UNVERIFIED");
 if(manifest.applicationId!==scope.appId||manifest.requirements?.hosting!=="vercel-shared"||
  !manifest.requirements.accessModes.includes("individual")||!manifest.requirements.dataPlane.includes("firebase-auth")||
  !manifest.requirements.dataPlane.includes("firestore"))add("INDIVIDUAL_RUNTIME_REQUIREMENTS_UNVERIFIED");
 const modules=manifest.modules.map(m=>{
  const entries=s.modules.filter(entry=>entry.id===scope.appId+"."+m.id);
  const current=entries[0]?.data;
  if(entries.length!==1||!current||current.appId!==scope.appId||current.moduleId!==m.id||current.name!==m.name||
   !((current.status==="draft"&&current.verified===false)||(current.status==="active"&&current.verified===true)))add("MODULE_CATALOG_MISMATCH");
  return {id:m.id,name:m.name,status:typeof current?.status==="string"?current.status:"missing",verified:current?.verified===true};
 });
 if(s.projectApps.length!==1||s.projectApps[0]?.id!==scope.appId||s.projectWorkloads.some(entry=>entry.id!==scope.appId))add("PRODUCT_PROJECT_CONFLICT");
 if(s.installationMatches.some(entry=>entry.id!==scope.hostname)||s.installationMatches.length>1)add("INSTALLATION_ID_CONFLICT");
 if(s.installation&&(!scopeMatches(s.installation,scope)||!runtimeMarker(s.installation)||s.installation.accessMode!=="individual"))add("HOSTNAME_BINDING_CONFLICT");
 if(s.installation&&(!runtimeObject(s.installation.release)||s.installation.release.sourceCommit!==release.sourceCommit||
  s.installation.release.deploymentId!==release.deploymentId))add("INSTALLATION_RELEASE_CHANGED");
 if(s.reservation&&(!scopeMatches(s.reservation,scope)||!runtimeMarker(s.reservation)))add("INSTALLATION_ID_CONFLICT");
 // Never adopt an older or partially written installation, nor repair it by silently resetting policy.
 if(Boolean(s.installation)!==Boolean(s.reservation))add("INCOMPLETE_REGISTRATION_REQUIRES_RECONCILIATION");
 if(s.installation&&(s.installation.status==="disabled"||s.installation.status==="terminated"))add("INSTALLATION_DISABLED");
 if(s.installation&&(typeof s.installation.status!=="string"||!["draft","active"].includes(s.installation.status)))add("INSTALLATION_STATE_UNVERIFIED");
 if(s.workload&&(!runtimeMarker(s.workload)||s.workload.appId!==scope.appId||s.workload.environment!=="production"||
  s.workload.projectId!==product.vercelProjectId||s.workload.projectName!==product.projectName))add("WORKLOAD_BINDING_CONFLICT");
 if(s.workload&&s.workload.enabled!==true)add("WORKLOAD_DISABLED");
 // Workload and first installation are created atomically. Any existing installation
 // of this app without its workload is partial state, including another tenant/ID.
 // Creating enabled:true here could otherwise unlock that installation's access.
 if(!s.workload&&(s.installation||!Array.isArray(s.existingAppInstallations)||s.existingAppInstallations.length>0))add("INCOMPLETE_REGISTRATION_REQUIRES_RECONCILIATION");
 const alreadyRegistered=problems.length===0&&Boolean(s.installation&&s.reservation&&s.workload);
 const mutation={
  installation:s.installation?null:{schemaVersion:1,runtimeProtocol:RUNTIME_PROTOCOL,...scope,status:"draft",verified:false,dataAuthorizationVerified:false,accessMode:"individual",release:{sourceCommit:release.sourceCommit,deploymentId:release.deploymentId}},
  reservation:s.reservation?null:{schemaVersion:1,runtimeProtocol:RUNTIME_PROTOCOL,...scope},
  workload:s.workload?null:{schemaVersion:1,runtimeProtocol:RUNTIME_PROTOCOL,appId:scope.appId,environment:"production",projectId:product.vercelProjectId,projectName:product.projectName,enabled:true},
 };
 const confirmationDigest=runtimeDigest({action:"REGISTER_RUNTIME_INSTALLATION_V1",scope,observation,snapshot:s,problems});
 return {mode:"RUNTIME_INSTALLATION_PLAN" as const,scope,product,release,modules,
  status:problems.length?"BLOCKED" as const:alreadyRegistered?"ALREADY_REGISTERED" as const:"READY_TO_REGISTER" as const,
  canApply:problems.length===0,alreadyRegistered,confirmationDigest,problems,
  steps:[
   {resource:"productionRelease",action:"VERIFY",reason:"PROVIDER_METADATA_OBSERVED_NOT_DATA_ACCEPTANCE"},
   {resource:"workload",action:s.workload?"REUSE":"CREATE",reason:"PRODUCT_IDENTITY_ONLY"},
   {resource:"installation",action:s.installation?"REUSE":"CREATE",reason:"DRAFT_WITH_DATA_AUTHORIZATION_DISABLED"},
   {resource:"dataAuthorization",action:"PENDING",reason:"REAL_IDENTITY_AND_ISOLATION_ACCEPTANCE_REQUIRED"},
  ],technicalReady:false as const,commercialAuthorized:false as const,writes:0,mutation};
}
