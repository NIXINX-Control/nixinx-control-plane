import {randomBytes} from "node:crypto";
import {accessDecision,suspensionEffective,tenantTimeZone,type License} from "./lifecycle";

type RecordData=Record<string,unknown>;
export type RuntimeScope={installationId:string;tenantId:string;appId:string;environment:"production";hostname:string};
export type RuntimeRequest={scope:RuntimeScope;moduleId?:string};
const id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const slug=/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const label=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function obj(x:unknown):RecordData {
 if(!x||typeof x!=="object"||Array.isArray(x))throw Error("INVALID_SCOPE");
 return x as RecordData;
}
export function parseRuntimeRequest(input:unknown):RuntimeRequest {
 const x=obj(input), s=obj(x.scope);
 if(Object.keys(x).some(k=>k!=="scope"&&k!=="moduleId")||
    Object.keys(s).length!==5||Object.keys(s).some(k=>!["installationId","tenantId","appId","environment","hostname"].includes(k))||
    typeof s.installationId!=="string"||!id.test(s.installationId)||
    typeof s.tenantId!=="string"||!id.test(s.tenantId)||
    typeof s.appId!=="string"||!slug.test(s.appId)||
    s.environment!=="production"||typeof s.hostname!=="string"||s.hostname.length>253)
   throw Error("INVALID_SCOPE");
 const suffix="."+s.appId+".nixinx.app";
 if(!s.hostname.endsWith(suffix)||!label.test(s.hostname.slice(0,-suffix.length)))throw Error("INVALID_HOST");
 if(x.moduleId!==undefined&&(typeof x.moduleId!=="string"||!slug.test(x.moduleId)))throw Error("INVALID_MODULE");
 return {scope:{installationId:s.installationId,tenantId:s.tenantId,appId:s.appId,environment:"production",hostname:s.hostname},...(typeof x.moduleId==="string"?{moduleId:x.moduleId}:{})};
}
/** Per-product workload approval, not customer configuration. No credentials in Firestore. */
export function workloadMatches(appId:string,record:RecordData|undefined,claims:RecordData,teamSlug:string,teamId:string):boolean {
 return Boolean(record?.enabled===true&&record.appId===appId&&record.environment==="production"&&
   typeof record.projectId==="string"&&/^prj_[A-Za-z0-9]+$/.test(record.projectId)&&
   typeof record.projectName==="string"&&/^[a-z0-9][a-z0-9-]{0,99}$/.test(record.projectName)&&
   claims.owner_id===teamId&&claims.project_id===record.projectId&&
   claims.sub==="owner:"+teamSlug+":project:"+record.projectName+":environment:production");
}
type Inputs={installation:RecordData|undefined;tenant:RecordData|undefined;app:RecordData|undefined;license:RecordData|undefined;module?:RecordData};
function permits(input:RuntimeRequest,r:Inputs,at:Date):boolean{
 const s=input.scope,i=r.installation,t=r.tenant,a=r.app,l=r.license,m=r.module;
 if(!i||!t||!a||!l||i.installationId!==s.installationId||i.tenantId!==s.tenantId||i.appId!==s.appId||
   i.hostname!==s.hostname||i.environment!==s.environment||i.verified!==true||i.status!=="active"||
   i.accessMode!=="individual"||i.dataAuthorizationVerified!==true||
   t.status!=="active"||a.status!=="active"||t.servicesTerminatedAt||
   suspensionEffective(t.servicesSuspensionAt,at)||
   l.tenantId!==s.tenantId||l.appId!==s.appId||
   typeof l.status!=="string"||!["active","trial","grace"].includes(l.status)||
   !Array.isArray(l.modules)||l.modules.some(x=>typeof x!=="string")||
   !Number.isInteger(l.graceDays)||Number(l.graceDays)<0||Number(l.graceDays)>90||
   (l.validUntil!==null&&(typeof l.validUntil!=="string"||!Number.isFinite(Date.parse(l.validUntil))))||
   (l.overrideUntil!==undefined&&l.overrideUntil!==null&&
     (typeof l.overrideUntil!=="string"||!Number.isFinite(Date.parse(l.overrideUntil)))))
   return false;
 if(input.moduleId&&(!m||m.appId!==s.appId||m.moduleId!==input.moduleId||m.status!=="active"||m.verified!==true))
   return false;
 return accessDecision(l as unknown as License,at,input.moduleId,tenantTimeZone(t.timeZone)).allowed;
}
/** Decision expiry cannot extend beyond a scheduled stop inside the next 30 seconds. */
export function evaluateRuntimeAccess(input:RuntimeRequest,records:Inputs,issuedAtMs:number,decisionVersion:number){
 if(!Number.isSafeInteger(issuedAtMs)||issuedAtMs<0||!Number.isSafeInteger(decisionVersion)||decisionVersion<0)
   throw Error("INVALID_TIME");
 const allowed=permits(input,records,new Date(issuedAtMs));
 let expiresAtMs=issuedAtMs;
 if(allowed){
   let low=issuedAtMs,high=issuedAtMs+30_000;
   if(permits(input,records,new Date(high)))expiresAtMs=high;
   else {
     while(high-low>1){const mid=low+Math.floor((high-low)/2);if(permits(input,records,new Date(mid)))low=mid;else high=mid;}
     expiresAtMs=high;
   }
 }
 return {schemaVersion:1,scope:input.scope,allowed:allowed&&expiresAtMs>issuedAtMs,issuedAtMs,expiresAtMs,decisionVersion,referenceCode:"NX-"+randomBytes(5).toString("hex").toUpperCase()};
}
export function timestampVersion(t:{seconds:number;nanoseconds:number}):number {
 const value=t.seconds*1_000_000+Math.floor(t.nanoseconds/1000);
 if(!Number.isSafeInteger(value)||value<0)throw Error("INVALID_VERSION");
 return value;
}
