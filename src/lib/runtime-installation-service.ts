import "server-only";
import type {NextRequest} from "next/server";
import type {Transaction} from "firebase-admin/firestore";
import {superadminUser,db,ok,fail,ApiError} from "./server";
import {DiscoveryUnavailable} from "./product-discovery-provider";
import {observeRuntimeProduct} from "./runtime-installation-provider";
import {installationReservationId,parseRuntimeInstallationInput,prepareRuntimeInstallation,type RuntimeProductObservation,type RuntimeInstallationSnapshot} from "./runtime-installation-plan";
import {prepareRuntimeReleaseVerification} from "./runtime-release-verification";
import type {RuntimeScope} from "./runtime-access";

export async function readRuntimeInstallationBody(request:Request,action:"plan"|"apply"){
 if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")throw new ApiError(415,"JSON content type required");
 const length=request.headers.get("content-length");
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>4096))throw new ApiError(413,"Request is too large");
 const reader=request.body?.getReader();
 if(!reader)throw new ApiError(400,"Invalid installation request");
 const chunks:Uint8Array[]=[];let bytes=0;
 try{
  for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;
   if(bytes>4096){await reader.cancel();throw new ApiError(413,"Request is too large");}chunks.push(part.value);}
 }finally{reader.releaseLock();}
 try{return parseRuntimeInstallationInput(JSON.parse(Buffer.concat(chunks).toString("utf8")),action==="apply");}
 catch{throw new ApiError(400,"Invalid installation request");}
}

export function runtimeInstallationRefs(scope:RuntimeScope){
 return {tenant:db.collection("tenants").doc(scope.tenantId),app:db.collection("apps").doc(scope.appId),
  installation:db.collection("appInstallations").doc(scope.hostname),workload:db.collection("runtimeWorkloads").doc(scope.appId),
  reservation:db.collection("runtimeInstallationIds").doc(installationReservationId(scope.installationId))};
}
export async function loadRuntimeProductObservation(scope:RuntimeScope):Promise<RuntimeProductObservation>{
 try{
  const app=await db.collection("apps").doc(scope.appId).get();
  return await observeRuntimeProduct(scope,app.data());
 }catch(error){
  if(error instanceof DiscoveryUnavailable)throw new ApiError(502,"Runtime provider discovery unavailable");
  throw new ApiError(409,"Product registration or production hostname could not be verified");
 }
}

/** Single snapshot; exact-key reads and bounded equality queries, no collection scans. */
export async function readRuntimeInstallationSnapshot(tx:Transaction,scope:RuntimeScope,observation:RuntimeProductObservation):Promise<RuntimeInstallationSnapshot>{
 const refs=runtimeInstallationRefs(scope);
 const [documents,installations,apps,workloads]=await Promise.all([
  tx.getAll(refs.tenant,refs.app,refs.installation,refs.workload,refs.reservation,
   ...observation.manifest.modules.map(module=>db.collection("appModules").doc(scope.appId+"."+module.id))),
  tx.get(db.collection("appInstallations").where("installationId","==",scope.installationId).limit(2)),
  tx.get(db.collection("apps").where("provisioning.vercelProjectId","==",observation.product.vercelProjectId).limit(2)),
  tx.get(db.collection("runtimeWorkloads").where("projectId","==",observation.product.vercelProjectId).limit(2)),
 ]);
 const rows=(docs:typeof installations.docs)=>docs.map(doc=>({id:doc.id,data:doc.data()}));
 // A new shared workload must not enable an unrelated existing installation of
 // the same product. Read by appId in this transaction, independently of its ID.
 const existingAppInstallations=documents[3].exists?[]:rows((await tx.get(
  db.collection("appInstallations").where("appId","==",scope.appId).limit(1)
 )).docs);
 return {tenant:documents[0].data(),app:documents[1].data(),installation:documents[2].data(),workload:documents[3].data(),reservation:documents[4].data(),
  modules:documents.slice(5).filter(doc=>doc.exists).map(doc=>({id:doc.id,data:doc.data()!})),
  installationMatches:rows(installations.docs),existingAppInstallations,projectApps:rows(apps.docs),projectWorkloads:rows(workloads.docs)};
}

export async function handleRuntimeInstallation(request:NextRequest,action:"plan"|"apply"){
 try{
  if(process.env.VERCEL_ENV!=="production")throw new ApiError(503,"CONTROL_NON_PRODUCTION_DISABLED");
  const actor=await superadminUser(request);
  const input=await readRuntimeInstallationBody(request,action);
  const observation=await loadRuntimeProductObservation(input.scope);
  if(action==="plan"){
   const snapshot=await db.runTransaction(tx=>readRuntimeInstallationSnapshot(tx,input.scope,observation),{readOnly:true});
   const {mutation,...plan}=prepareRuntimeInstallation(input.scope,observation,snapshot);
   const release=prepareRuntimeReleaseVerification(input.scope,observation,snapshot);
   return ok({...plan,canVerifyRelease:release.canVerifyRelease,verifyReleaseDigest:release.confirmationDigest,releaseVerificationProblems:release.problems,releaseAlreadyVerified:release.alreadyVerified});
  }
  const refs=runtimeInstallationRefs(input.scope);
  const receipt=await db.runTransaction(async tx=>{
   const snapshot=await readRuntimeInstallationSnapshot(tx,input.scope,observation);
   const plan=prepareRuntimeInstallation(input.scope,observation,snapshot);
   if(!plan.canApply)throw new ApiError(409,"Registration blocked: "+plan.problems.join(", "));
   // Exact repeat is a no-op; never reset a verified policy or enable a disabled workload.
   if(plan.alreadyRegistered)return {status:"ALREADY_REGISTERED" as const,writes:0};
   if(plan.confirmationDigest!==input.confirmationDigest)throw new ApiError(409,"Plan changed; generate a new plan");
   if(!plan.mutation.installation||!plan.mutation.reservation)throw new ApiError(409,"Registration requires reconciliation");
   const at=new Date().toISOString();
   tx.create(refs.installation,{...plan.mutation.installation,createdAt:at,updatedAt:at});
   tx.create(refs.reservation,{...plan.mutation.reservation,createdAt:at});
   if(plan.mutation.workload)tx.create(refs.workload,{...plan.mutation.workload,createdAt:at,updatedAt:at});
   tx.create(db.collection("audit").doc(),{actor,action:"REGISTER_RUNTIME_INSTALLATION_INACTIVE",target:input.scope.hostname,scope:input.scope,
    sourceCommit:observation.release.sourceCommit,deploymentId:observation.release.deploymentId,confirmationDigest:input.confirmationDigest,at});
   return {status:"REGISTERED_INACTIVE" as const,writes:3+Number(Boolean(plan.mutation.workload))};
  });
  // A failed readback never means rollback. The next PLAN reconciles the persisted result before retry.
  const check=await db.runTransaction(tx=>readRuntimeInstallationSnapshot(tx,input.scope,observation),{readOnly:true});
  const readback=prepareRuntimeInstallation(input.scope,observation,check);
  if(!readback.canApply||!readback.alreadyRegistered)throw new ApiError(409,"Registration readback changed; generate a new plan before retrying");
  return ok({...receipt,scope:input.scope,sourceCommit:observation.release.sourceCommit,deploymentId:observation.release.deploymentId,
   readbackVerified:true,technicalReady:false,commercialAuthorized:false});
 }catch(error){return fail(error);}
}
