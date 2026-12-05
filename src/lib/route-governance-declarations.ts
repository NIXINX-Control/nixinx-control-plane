import {createHash} from "node:crypto";
import {parseGovernanceScope,parseRoutes,registeredScopeMatches,type Scope} from "./route-governance";
type Row=Record<string,unknown>;
type ModuleRow=Readonly<{id:string;data:Row}>;
type Release=Readonly<{sourceCommit:string;deploymentId:string}>;
type Declaration=Readonly<{moduleId:string;routes:readonly string[]}>;
const object=(v:unknown):v is Row=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const bad=()=>Error("GOVERNANCE_DECLARATION_UNVERIFIED");
const sha=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{40}$/.test(v);
const deployment=(v:unknown):v is string=>typeof v==="string"&&/^dpl_[A-Za-z0-9]{8,80}$/.test(v);
const digest=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const moduleId=(v:unknown):v is string=>typeof v==="string"&&/^[a-z][a-z0-9-]{0,61}[a-z0-9]?$/.test(v)&&v.length<=63;
function releaseOf(value:unknown):Release{
 if(!object(value)||!sha(value.sourceCommit)||!deployment(value.deploymentId))throw bad();
 return {sourceCommit:value.sourceCommit,deploymentId:value.deploymentId};
}
function normalizedIds(value:unknown):string[]{
 if(!Array.isArray(value)||value.length>100||!value.every(moduleId)||new Set(value).size!==value.length)throw bad();
 return [...value].sort();
}
function declarations(value:unknown,ids:readonly string[]):Declaration[]{
 if(!Array.isArray(value)||value.length!==ids.length)throw bad();
 const list=value.map(row=>{
  if(!object(row)||Object.keys(row).length!==2||!moduleId(row.moduleId))throw bad();
  return {moduleId:row.moduleId,routes:parseRoutes(row.routes)};
 }).sort((a,b)=>a.moduleId<b.moduleId?-1:a.moduleId>b.moduleId?1:0);
 if(JSON.stringify(list.map(r=>r.moduleId))!==JSON.stringify(ids))throw bad();
 if(list.reduce((n,r)=>n+r.routes.length,0)>4096||Buffer.byteLength(JSON.stringify(list),"utf8")>700_000)throw bad();
 // A route family cannot silently authorize a different module's routes.
 const patterns=list.flatMap(m=>m.routes.map(p=>({id:m.moduleId,p})));
 const matches=(p:string,q:string)=>p===q||(p.endsWith("/*")&&q.startsWith(p.slice(0,-1)));
 for(let i=0;i<patterns.length;i++)for(let j=i+1;j<patterns.length;j++)
  if(patterns[i].id!==patterns[j].id&&(matches(patterns[i].p,patterns[j].p)||matches(patterns[j].p,patterns[i].p)))throw bad();
 return list;
}
function evidenceDigest(scope:Scope,release:Release,modules:readonly Declaration[]){
 return createHash("sha256").update(JSON.stringify({schemaVersion:1,scope:parseGovernanceScope(scope),release:releaseOf(release),modules})).digest("hex");
}
/** Candidate evidence to be included by the existing authorized release
 * verifier, after verifying its observation. This pure function does not
 * verify provider signatures, write a receipt, activate an installation or
 * alter the current catalog. The FDV owns acceptance of this representation. */
export function prepareRouteDeclarationEvidence(scopeInput:unknown,observation:unknown){
 const scope=parseGovernanceScope(scopeInput);
 if(scope.siteId!==null||!object(observation)||!object(observation.product)||observation.product.appId!==scope.productId||
  !object(observation.release)||observation.release.hostname!==scope.hostname||!object(observation.manifest)||
  observation.manifest.applicationId!==scope.productId||!Array.isArray(observation.manifest.modules)||
  !object(observation.manifest.routeGovernance)||observation.manifest.routeGovernance.schemaVersion!==1)throw bad();
 const release=releaseOf(observation.release);
 const ids=normalizedIds(observation.manifest.modules.map(m=>object(m)?m.id:null));
 const modules=declarations(observation.manifest.routeGovernance.modules,ids);
 return {schemaVersion:1,modules,digest:evidenceDigest(scope,release,modules)};
}
/** Read only evidence from an exact existing, server-owned release receipt.
 * Current appModules remain the authority for module status and ownership.
 * A historical receipt without route evidence cannot authorize anything.
 * Retired/draft module declarations remain in the ownership check. */
export function verifiedRoutesFromReceipt(scopeInput:unknown,installation:unknown,receipt:unknown,rows:readonly ModuleRow[]):ReadonlyMap<string,unknown>{
 const scope=parseGovernanceScope(scopeInput);
 if(scope.siteId!==null||!registeredScopeMatches(installation,scope)||!object(installation)||!registeredScopeMatches(receipt,scope)||!object(receipt)||
  receipt.schemaVersion!==1||receipt.runtimeProtocol!=="nixinx-runtime-v1"||receipt.operation!=="VERIFY_RUNTIME_RELEASE_V1"||
  !digest(receipt.observationDigest)||!digest(receipt.moduleStateDigest)||!digest(receipt.confirmationDigest)||!object(receipt.routeDeclarations)||receipt.routeDeclarations.schemaVersion!==1)throw bad();
 const release=releaseOf(installation.release),recorded=releaseOf(receipt);
 if(release.sourceCommit!==recorded.sourceCommit||release.deploymentId!==recorded.deploymentId)throw bad();
 const ids=normalizedIds(receipt.moduleIds),modules=declarations(receipt.routeDeclarations.modules,ids);
 if(receipt.routeDeclarations.digest!==evidenceDigest(scope,release,modules))throw bad();
 const catalogIds=normalizedIds(rows.map(row=>row.data.moduleId));
 if(JSON.stringify(catalogIds)!==JSON.stringify(ids)||rows.some(row=>row.id!==scope.productId+"."+row.data.moduleId||row.data.appId!==scope.productId||
  (row.data.status==="active"&&row.data.verified===true&&(row.data.verifiedCommit!==release.sourceCommit||row.data.verifiedDeploymentId!==release.deploymentId))))throw bad();
 return new Map(modules.map(m=>[scope.productId+"."+m.moduleId,m.routes]));
}
