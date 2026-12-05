import type {Firestore,Transaction} from "firebase-admin/firestore";
import {GOVERNANCE_COLLECTION,parseGovernanceScope,preparePublication,type Scope} from "./route-governance";
import {readGovernanceBinding} from "./route-governance-service";
import {evaluateEffectiveRoutes} from "./route-governance-effective";
import {verifiedRoutesFromReceipt} from "./route-governance-declarations";

type ModuleRow=Readonly<{id:string;data:Record<string,unknown>}>;
/** Internal adapter port only. Implementations must read the accepted verified
 * product route declarations within THIS transaction. No network, writes,
 * caller-supplied grants or commercial policy. Not a physical storage schema. */
export type ReadDeclaredRoutes=(tx:Transaction,scope:Scope,modules:readonly ModuleRow[],installation:unknown)=>Promise<ReadonlyMap<string,unknown>>;

/** Candidate composition for existing legacy registrations only. Recompute
 * from current authoritative records on every transaction attempt. No stale
 * precomputed decision, HTTP writer, scheduler, license mutation or new catalog.
 * The declaration adapter remains unimplemented outside test fixtures until
 * the common FDV contract accepts its authoritative source. */
export async function materializeCurrentRoutes(db:Firestore,input:{scope:unknown;actor:string;reason:string},readDeclaredRoutes:ReadDeclaredRoutes){
 const scope=parseGovernanceScope(input.scope);
 if(scope.siteId!==null)throw Error("GOVERNANCE_SITE_POLICY_PENDING");
 if(typeof input.actor!=="string"||!input.actor.trim()||input.actor.length>128||typeof input.reason!=="string"||!input.reason.trim()||input.reason.length>300)throw Error("GOVERNANCE_AUDIT");
 const ref=db.collection(GOVERNANCE_COLLECTION).doc(scope.installationId);
 const audit=db.collection("audit").doc();
 return db.runTransaction(async tx=>{
  const binding=await readGovernanceBinding(tx,db,scope);
  if(!binding)throw Error("GOVERNANCE_BINDING");
  const [license,previous]=await tx.getAll(db.collection("licenses").doc(scope.tenantId+"_"+scope.productId),ref);
  const modules=await tx.get(db.collection("appModules").where("appId","==",scope.productId).limit(101));
  if(modules.size>100)throw Error("GOVERNANCE_CATALOG_INCOMPLETE");
  const rows=modules.docs.map(s=>({id:s.id,data:s.data()}));
  for(const row of rows)if(typeof row.data.moduleId!=="string"||row.id!==scope.productId+"."+row.data.moduleId)throw Error("GOVERNANCE_CATALOG_INCOMPLETE");
  const declarations=await readDeclaredRoutes(tx,scope,rows,binding.installation);
  if(declarations.size!==rows.length||rows.some(row=>!declarations.has(row.id)))throw Error("GOVERNANCE_CATALOG_INCOMPLETE");
  const catalog=rows.map(row=>({...row.data,routes:declarations.get(row.id)}));
  const effective=evaluateEffectiveRoutes(scope,{...binding,license:license.data(),catalog},Math.floor(previous.readTime.toMillis()));
  // Validate the current document and revision inside the transaction. Do not
  // manufacture a new revision for malformed or mismatched stored state.
  const prior=previous.data();
  const expected=prior===undefined?null:prior.revision;
  if(prior!==undefined&&(typeof expected!=="number"||!Number.isSafeInteger(expected)||expected<1))throw Error("GOVERNANCE_STORED_SCOPE");
  const result=preparePublication(scope,effective.routes,expected,prior);
  if(result.changed){
   tx.set(ref,result.document);
   tx.create(audit,{actor:input.actor,reason:input.reason,action:"MATERIALIZE_EFFECTIVE_ROUTE_AUTHORIZATIONS_V1",target:scope.installationId,scope,revision:result.document.revision,routeCount:result.document.routes.length,at:new Date().toISOString()});
  }
  return {revision:result.document.revision,changed:result.changed,writes:result.changed?2:0,nextEffectiveChangeAtMs:effective.nextEffectiveChangeAtMs};
 });
}

/** Candidate server-internal composition. receiptId comes from the trusted
 * existing release verifier, not a browser or Provider. No new collection,
 * network read, or fallback to unverified declarations. Not mounted. */
export function materializeVerifiedCurrentRoutes(db:Firestore,input:{scope:unknown;actor:string;reason:string;receiptId:string}){
 if(typeof input.receiptId!=="string"||!/^[a-f0-9]{64}$/.test(input.receiptId))throw Error("GOVERNANCE_DECLARATION_UNVERIFIED");
 return materializeCurrentRoutes(db,input,async(tx,scope,rows,installation)=>{
  const receipt=await tx.get(db.collection("runtimeReleaseVerifications").doc(input.receiptId));
  return verifiedRoutesFromReceipt(scope,installation,receipt.data(),rows);
 });
}
