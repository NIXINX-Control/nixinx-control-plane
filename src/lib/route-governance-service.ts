import {createHash} from "node:crypto";
import type {Firestore,Transaction} from "firebase-admin/firestore";
import {GOVERNANCE_COLLECTION,parseGovernanceScope,registeredScopeMatches,preparePublication,type Scope} from "./route-governance";

/** No new registry. Read the same exact installation, unique ID reservation and workload used by Control. */
export async function readGovernanceBinding(tx:Transaction,db:Firestore,scope:Scope){
 const [installation,reservation,workload,tenant,app]=await tx.getAll(
  db.collection("appInstallations").doc(scope.hostname),
  db.collection("runtimeInstallationIds").doc(createHash("sha256").update(scope.installationId).digest("hex")),
  db.collection("runtimeWorkloads").doc(scope.productId),
  db.collection("tenants").doc(scope.tenantId),
  db.collection("apps").doc(scope.productId)
 );
 if(!registeredScopeMatches(installation.data(),scope)||!registeredScopeMatches(reservation.data(),scope)||!tenant.exists||!app.exists)return null;
 return {workload:workload.data(),installation:installation.data(),tenant:tenant.data(),app:app.data()};
}

/** Server-internal projection writer. The caller must be Control's authoritative decision producer.
 * No HTTP writer, Provider input, commercial calculation, lifecycle change, deletion, or automatic trigger here.
 * Only a confirmed registry and expected revision allow a transaction. A stale decision must be recomputed by Control.
 */
export async function publishEffectiveRoutes(db:Firestore,input:{scope:unknown;routes:unknown;expectedRevision:number|null;actor:string;reason:string}){
 const scope=parseGovernanceScope(input.scope);
 if(typeof input.actor!=="string"||!input.actor.trim()||input.actor.length>128||typeof input.reason!=="string"||!input.reason.trim()||input.reason.length>300)throw Error("GOVERNANCE_AUDIT");
 const ref=db.collection(GOVERNANCE_COLLECTION).doc(scope.installationId);
 const audit=db.collection("audit").doc();
 return db.runTransaction(async tx=>{
  if(!await readGovernanceBinding(tx,db,scope))throw Error("GOVERNANCE_BINDING");
  const previous=await tx.get(ref);
  const result=preparePublication(scope,input.routes,input.expectedRevision,previous.data());
  if(result.changed){
   // Empty routes is a real suspension; keep document and revision for open listeners.
   tx.set(ref,result.document);
   tx.create(audit,{actor:input.actor,reason:input.reason,action:"PUBLISH_EFFECTIVE_ROUTE_AUTHORIZATIONS_V1",target:scope.installationId,scope,revision:result.document.revision,routeCount:result.document.routes.length,at:new Date().toISOString()});
  }
  return {revision:result.document.revision,changed:result.changed,writes:result.changed?2:0};
 });
}
