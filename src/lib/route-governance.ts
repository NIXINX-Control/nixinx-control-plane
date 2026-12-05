/** Candidate protocol from the single FDV contract #493; no commercial decisions. */
export const CENTRAL_PROJECT="nixinx-control";
export const GOVERNANCE_COLLECTION="routeAuthorizations";
export const GOVERNANCE_VERSION=1;
export const TECHNICAL_UID_PREFIX="nxgov_";
export type Scope=Readonly<{tenantId:string;productId:string;installationId:string;siteId:string|null;hostname:string;environment:"production"}>;
export type RouteDocument=Readonly<{schemaVersion:1;scope:Scope;revision:number;routes:readonly string[]}>;
type Row=Record<string,unknown>;
const object=(v:unknown):v is Row=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const label=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const keys=["tenantId","productId","installationId","siteId","hostname","environment"];
const validId=(v:unknown):v is string=>typeof v==="string"&&id.test(v);
const validHostname=(v:unknown):v is string=>typeof v==="string"&&v.length<=253&&v.split(".").length>=2&&v.split(".").every(x=>label.test(x));
export function parseGovernanceScope(v:unknown):Scope{
 if(!object(v)||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k))||
  !validId(v.tenantId)||!validId(v.productId)||!validId(v.installationId)||
  (v.siteId!==null&&!validId(v.siteId))||!validHostname(v.hostname)||v.environment!=="production")
  throw Error("GOVERNANCE_SCOPE");
 return {tenantId:v.tenantId,productId:v.productId,installationId:v.installationId,siteId:v.siteId,hostname:v.hostname,environment:"production"};
}
function scopeEquals(a:unknown,b:Scope){
 try{const s=parseGovernanceScope(a);return keys.every(k=>s[k as keyof Scope]===b[k as keyof Scope]);}catch{return false;}
}
/** Existing Control uses appId and hostname-keyed registration plus a unique ID reservation.
 * Missing legacy siteId is equivalent only to an explicitly null scope. */
export function registeredScopeMatches(row:unknown,s:Scope){
 return object(row)&&row.tenantId===s.tenantId&&row.appId===s.productId&&row.installationId===s.installationId&&
  row.hostname===s.hostname&&row.environment===s.environment&&(row.siteId===undefined?null:row.siteId)===s.siteId;
}
export function technicalUid(s:Scope){return TECHNICAL_UID_PREFIX+s.installationId;}
export function technicalClaims(s:Scope){return {nxGovernanceVersion:GOVERNANCE_VERSION,nxInstallationId:s.installationId};}
const exact=(p:string)=>p==="/"||/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(p);
const pattern=(p:string)=>exact(p)||(p.endsWith("/*")&&p!=="/*"&&exact(p.slice(0,-2)));
export function parseRoutes(v:unknown):string[]{
 if(!Array.isArray(v)||v.length>4096||!v.every(p=>typeof p==="string"&&p.length<=1024&&pattern(p))||new Set(v).size!==v.length)throw Error("GOVERNANCE_ROUTES");
 const routes=[...v] as string[];
 // Keep the entire projection comfortably within Firestore's 1 MiB document limit.
 if(Buffer.byteLength(JSON.stringify(routes),"utf8")>700_000)throw Error("GOVERNANCE_ROUTES_SIZE");
 return routes.sort();
}
function revision(v:unknown):v is number{return typeof v==="number"&&Number.isSafeInteger(v)&&v>=1;}
export function preparePublication(scopeInput:unknown,routeInput:unknown,expectedRevision:unknown,previous:unknown){
 const scope=parseGovernanceScope(scopeInput),routes=parseRoutes(routeInput);
 if(expectedRevision!==null&&!revision(expectedRevision))throw Error("GOVERNANCE_REVISION");
 if(previous===undefined){
  if(expectedRevision!==null)throw Error("GOVERNANCE_CONFLICT");
  return {changed:true,document:{schemaVersion:1,scope,revision:1,routes} satisfies RouteDocument};
 }
 if(!object(previous)||previous.schemaVersion!==1||!scopeEquals(previous.scope,scope)||!revision(previous.revision))
  throw Error("GOVERNANCE_STORED_SCOPE");
 const oldRoutes=parseRoutes(previous.routes);
 if(previous.revision!==expectedRevision)throw Error("GOVERNANCE_CONFLICT");
 const current={schemaVersion:1,scope,revision:previous.revision,routes:oldRoutes} satisfies RouteDocument;
 if(JSON.stringify(oldRoutes)===JSON.stringify(routes))return {changed:false,document:current};
 if(previous.revision===Number.MAX_SAFE_INTEGER)throw Error("GOVERNANCE_REVISION");
 return {changed:true,document:{schemaVersion:1,scope,revision:previous.revision+1,routes} satisfies RouteDocument};
}
