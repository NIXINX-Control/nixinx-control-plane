import {accessDecision,localDayBoundary,suspensionEffective,tenantTimeZone,type License} from "./lifecycle";
import {normalizeSelectedModules,MODULE_ID_PATTERN} from "./catalog";
import {parseGovernanceScope,parseRoutes,registeredScopeMatches,type Scope} from "./route-governance";

type Row=Record<string,unknown>;
type CatalogEntry={appId:string;moduleId:string;status:string;verified:boolean;routes:readonly string[]};
type ProjectionInputs={installation:unknown;tenant:unknown;app:unknown;workload:unknown;license:unknown;catalog:unknown};
const object=(x:unknown):x is Row=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const deny=()=>Error("GOVERNANCE_EFFECTIVE_INPUT");
const date=(x:unknown)=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const optionalDate=(x:unknown)=>x===null||x===undefined||date(x);
const same=(a:readonly string[],b:readonly string[])=>JSON.stringify(a)===JSON.stringify(b);
const contains=(pattern:string,path:string)=>pattern===path||(pattern.endsWith("/*")&&path.startsWith(pattern.slice(0,-1)));
function overlap(a:string,b:string){
 if(a===b)return true;
 if(a.endsWith("/*")&&b.endsWith("/*"))return a.slice(0,-1).startsWith(b.slice(0,-1))||b.slice(0,-1).startsWith(a.slice(0,-1));
 return contains(a,b)||contains(b,a);
}
/** Candidate adapter input only: the complete explicit route declaration must
 * come from the authoritative verified product catalog. No guessed physical
 * field, module-name-to-route conversion or additional entitlement registry. */
function catalogFor(scope:Scope,value:unknown):CatalogEntry[]{
 if(!Array.isArray(value)||value.length>100)throw deny();
 const entries:CatalogEntry[]=[],seen=new Set<string>();
 for(const row of value){
  if(!object(row)||row.appId!==scope.productId||typeof row.moduleId!=="string"||!MODULE_ID_PATTERN.test(row.moduleId)||seen.has(row.moduleId)||
   typeof row.status!=="string"||!["draft","active","retired"].includes(row.status)||typeof row.verified!=="boolean")throw deny();
  seen.add(row.moduleId);
  entries.push({appId:scope.productId,moduleId:row.moduleId,status:row.status,verified:row.verified,routes:parseRoutes(row.routes)});
 }
 // An allowed wildcard may not reach a route reserved for a different module,
 // including a currently unlicensed/retired one. Require reconciliation instead.
 const patterns=entries.flatMap(m=>m.routes.map(route=>({module:m.moduleId,route})));
 if(patterns.length>4096)throw deny();
 for(let i=0;i<patterns.length;i++)for(let j=i+1;j<patterns.length;j++)
  if(patterns[i].module!==patterns[j].module&&overlap(patterns[i].route,patterns[j].route))throw Error("GOVERNANCE_ROUTE_OVERLAP");
 return entries;
}
function licenseFor(scope:Scope,value:unknown):License|null{
 if(value===undefined||value===null)return null;
 if(!object(value)||value.tenantId!==scope.tenantId||value.appId!==scope.productId||
  (value.siteId!==undefined&&value.siteId!==null)||typeof value.status!=="string"||!["pending","trial","active","grace","suspended","terminated"].includes(value.status)||
  !Number.isInteger(value.graceDays)||Number(value.graceDays)<0||Number(value.graceDays)>90||
  (value.validUntil!==null&&!date(value.validUntil))||!optionalDate(value.overrideUntil)||!optionalDate(value.suspensionAt))throw deny();
 const modules=normalizeSelectedModules(value.modules);
 return {...value,modules} as unknown as License;
}
/** Read from one authoritative Control snapshot. Existing lifecycle is the sole
 * commercial evaluator. This does not publish, schedule, mutate or grant any
 * access. This adapter uses the existing legacy installation readiness gates;
 * public/governance-only products require their own accepted technical binding.
 * The legacy tenant/app license cannot authorize a site-scoped install. */
export function evaluateEffectiveRoutes(scopeInput:unknown,records:ProjectionInputs,nowMs:number){
 const scope=parseGovernanceScope(scopeInput);
 if(scope.siteId!==null)throw Error("GOVERNANCE_SITE_POLICY_PENDING");
 if(!Number.isSafeInteger(nowMs)||nowMs<0||!Number.isFinite(new Date(nowMs).getTime()))throw deny();
 const {installation,tenant,app,workload}=records;
 if(!registeredScopeMatches(installation,scope)||!object(installation)||!object(tenant)||!object(app)||!object(workload)||
  workload.appId!==scope.productId||workload.environment!==scope.environment||typeof workload.enabled!=="boolean"||
  !["active","archived"].includes(String(tenant.status))||!["active","archived"].includes(String(app.status))||
  typeof installation.status!=="string"||!["draft","active","disabled","suspended","terminated"].includes(installation.status)||
  typeof installation.verified!=="boolean"||!optionalDate(tenant.servicesSuspensionAt)||!optionalDate(tenant.servicesTerminatedAt))throw deny();
 const license=licenseFor(scope,records.license);
 const catalog=catalogFor(scope,records.catalog);
 const catalogIds=new Set(catalog.map(m=>m.moduleId));
 if(license?.modules.some(m=>!catalogIds.has(m)))throw Error("GOVERNANCE_CATALOG_INCOMPLETE");
 const zone=tenantTimeZone(tenant.timeZone);
 if(tenant.timeZone!==null&&tenant.timeZone!==undefined&&!zone)throw deny();
 const eligible=installation.status==="active"&&installation.verified===true&&installation.accessMode==="individual"&&installation.dataAuthorizationVerified===true&&workload.enabled===true&&tenant.status==="active"&&app.status==="active"&&!tenant.servicesTerminatedAt;
 const tenantSuspensionAt=tenant.servicesSuspensionAt;
 function at(ms:number):string[]{
  const time=new Date(ms);
  if(!eligible||suspensionEffective(tenantSuspensionAt,time)||!license||!accessDecision(license,time,undefined,zone).allowed)return [];
  const list=catalog.filter(m=>m.status==="active"&&m.verified===true&&accessDecision(license,time,m.moduleId,zone).allowed).flatMap(m=>m.routes);
  return parseRoutes([...new Set(list)]);
 }
 const routes=at(nowMs);
 // A scheduler may use this one-shot hint, not a periodic refresh. Only
 // boundaries already represented by existing Control lifecycle are included.
 const candidates=new Set<number>();
 for(const value of [tenant.servicesSuspensionAt,license?.suspensionAt])if(typeof value==="string")candidates.add(Date.parse(value));
 if(license?.validUntil!==null&&license?.validUntil!==undefined){
  const expiration=Date.parse(license.validUntil);
  candidates.add(expiration+1);
  if(license.graceDays>0)candidates.add(zone?localDayBoundary(new Date(expiration),zone,license.graceDays+1).getTime():expiration+license.graceDays*86400000+1);
 }
 if(license?.overrideUntil)candidates.add(Date.parse(license.overrideUntil)+1);
 const nextEffectiveChangeAtMs=[...candidates].filter(t=>Number.isSafeInteger(t)&&t>nowMs&&Number.isFinite(new Date(t).getTime())).sort((a,b)=>a-b).find(t=>!same(routes,at(t)))??null;
 return {routes,nextEffectiveChangeAtMs};
}
