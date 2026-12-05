import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
function load(file,deps={}){
 const out=ts.transpileModule(fs.readFileSync(new URL("../src/lib/"+file,import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const e={};Function("require","exports",out)(n=>{if(!(n in deps))throw Error(n);return deps[n];},e);return e;
}
const lifecycle=load("lifecycle.ts"),catalog=load("catalog.ts"),protocol=load("route-governance.ts");
const {evaluateEffectiveRoutes}=load("route-governance-effective.ts",{"./lifecycle":lifecycle,"./catalog":catalog,"./route-governance":protocol});
const now=Date.parse("2026-12-05T17:00:00Z");
const scope={tenantId:"NORTE",productId:"blueprint",installationId:"inst-norte",siteId:null,hostname:"north.nixinx.site",environment:"production"};
function fixture(s=scope){
 return {installation:{tenantId:s.tenantId,appId:s.productId,installationId:s.installationId,hostname:s.hostname,environment:s.environment,status:"active",verified:true,accessMode:"individual",dataAuthorizationVerified:true},
 tenant:{status:"active",timeZone:"America/Toronto"},app:{status:"active"},workload:{appId:s.productId,environment:"production",enabled:true},
 license:{tenantId:s.tenantId,appId:s.productId,status:"active",validUntil:null,graceDays:0,modules:["home","portal"]},
 catalog:[{appId:s.productId,moduleId:"home",status:"active",verified:true,routes:["/"]},{appId:s.productId,moduleId:"portal",status:"active",verified:true,routes:["/portal","/portal/*"]},{appId:s.productId,moduleId:"training",status:"active",verified:true,routes:["/training/*"]}]};
}
const evalAt=(f,t=now,s=scope)=>evaluateEffectiveRoutes(s,f,t);
test("explicit declared routes only; module suspension does not change root or other installation",()=>{
 const a=fixture(),south={...scope,tenantId:"SUR",installationId:"inst-sur",hostname:"south.nixinx.site"},b=fixture(south);
 assert.deepEqual(evalAt(a).routes,["/","/portal","/portal/*"]);
 a.license.modules=["home"];assert.deepEqual(evalAt(a).routes,["/"]);
 assert.deepEqual(evalAt(b,now,south).routes,["/","/portal","/portal/*"]);
 a.license.modules=["home","portal"];assert.deepEqual(evalAt(a).routes,["/","/portal","/portal/*"]);
});
test("confirmed license absent, suspension, termination or technical readiness absent cannot grant",()=>{
 for(const change of [f=>f.license=null,f=>f.license.status="suspended",f=>f.license.status="terminated",f=>f.installation.status="draft",f=>f.installation.verified=false,f=>f.workload.enabled=false,f=>f.tenant.servicesTerminatedAt=new Date(now).toISOString(),f=>f.app.status="archived"]){
  const f=fixture();change(f);assert.deepEqual(evalAt(f).routes,[]);
 }
 const f=fixture();f.catalog[1].verified=false;assert.deepEqual(evalAt(f).routes,["/"]);
});
test("scheduled existing lifecycle suspension, grace and exception use policy and exact next effective boundary",()=>{
 const f=fixture();f.license.suspensionAt=new Date(now+1000).toISOString();
 assert.equal(evalAt(f).nextEffectiveChangeAtMs,now+1000);assert.deepEqual(evalAt(f,now+1000).routes,[]);
 f.license.suspensionAt=null;f.license.validUntil=new Date(now+1000).toISOString();
 assert.equal(evalAt(f).nextEffectiveChangeAtMs,now+1001);assert.deepEqual(evalAt(f,now+1001).routes,[]);
 f.license.graceDays=1;const end=lifecycle.localDayBoundary(new Date(now+1000),f.tenant.timeZone,2).getTime();
 assert.equal(evalAt(f).nextEffectiveChangeAtMs,end);
 f.license.overrideUntil=new Date(end+1000).toISOString();
 assert.equal(evalAt(f).nextEffectiveChangeAtMs,end+1001);assert.deepEqual(evalAt(f,end+1001).routes,[]);
});
test("wrong scope, incomplete catalog, malformed state and legacy site licensing block projection",()=>{
 for(const change of [f=>f.installation.tenantId="SUR",f=>f.license.appId="other",f=>f.license.modules=["unknown"],f=>delete f.catalog[1].routes,f=>f.license.graceDays="3",f=>f.tenant.timeZone="invalid",f=>f.license.overrideUntil=42]){
  const f=fixture();change(f);assert.throws(()=>evalAt(f));
 }
 assert.throws(()=>evalAt(fixture(),now,{...scope,siteId:"site1"}),/SITE_POLICY_PENDING/);
});
test("wildcard ownership cannot overlap another module, even one not licensed or retired",()=>{
 for(const route of ["/portal/a","/portal/child/*","/portal/*"]){
  const f=fixture();f.catalog[2].routes=[route];f.catalog[2].status="retired";
  assert.throws(()=>evalAt(f),/ROUTE_OVERLAP/);
 }
 const f=fixture();f.catalog[2].routes=["/portals/*"];assert.deepEqual(evalAt(f).routes,["/","/portal","/portal/*"]);
});
test("no inferred routes from module names or public root",()=>{
 const f=fixture();f.catalog.forEach(m=>m.routes=[]);assert.deepEqual(evalAt(f).routes,[]);
});

test("legacy installation readiness: no commercial grant bypasses data authorization or access mode",()=>{
 for(const [field,value] of [["dataAuthorizationVerified",false],["dataAuthorizationVerified",undefined],["dataAuthorizationVerified","true"],["accessMode","public"],["accessMode",undefined]]){
  const f=fixture();f.installation[field]=value;
  assert.deepEqual(evalAt(f).routes,[],field+":"+String(value));
 }
 assert.deepEqual(evalAt(fixture()).routes,["/","/portal","/portal/*"]);
});
