import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as crypto from "node:crypto";
import ts from "typescript";

const cache=new Map();
function load(name){
 if(cache.has(name))return cache.get(name);
 const source=fs.readFileSync(new URL("../src/lib/"+name+".ts",import.meta.url),"utf8");
 const output=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const exports={};cache.set(name,exports);
 Function("require","exports",output)(path=>path==="node:crypto"?crypto:load(path.replace(/^\.\//,"")),exports);return exports;
}
const {parseRuntimeInstallationInput:parse,prepareRuntimeInstallation:prepare,installationReservationId}=load("runtime-installation-plan");
const {evaluateRuntimeAccess}=load("runtime-access");
const scope={installationId:"pilot-norte-blueprint",tenantId:"norte",appId:"blueprint",environment:"production",hostname:"norte.blueprint.nixinx.app"};
const observation={product:{appId:"blueprint",name:"Blueprint",repository:"NIXINX-Software/nixinx-blueprint",vercelProjectId:"prj_blueprint123",projectName:"blueprint"},
 release:{sourceCommit:"a".repeat(40),deploymentId:"dpl_blueprint123",hostname:scope.hostname},
 manifest:{schemaVersion:1,applicationId:"blueprint",applicationName:"Blueprint",source:"src/modules/manifest.ts",moduleSource:"modules",modules:[{id:"hello",name:"Hello"}],
  runtimeContract:{schemaVersion:1,protocol:"nixinx-runtime-v1",registration:"governance-only"},
  requirements:{schemaVersion:1,hosting:"vercel-shared",accessModes:["individual"],dataPlane:["firebase-auth","firestore"]}}};
function fixture(){return {tenant:{status:"active"},app:{status:"active",provisioning:{repository:observation.product.repository,vercelProjectId:observation.product.vercelProjectId}},
 installation:undefined,workload:undefined,reservation:undefined,modules:[{id:"blueprint.hello",data:{appId:"blueprint",moduleId:"hello",name:"Hello",status:"draft",verified:false}}],
 installationMatches:[],existingAppInstallations:[],projectApps:[{id:"blueprint",data:{}}],projectWorkloads:[]};}
function registered(){const s=fixture(),p=prepare(scope,observation,s);Object.assign(s,p.mutation);s.installationMatches=[{id:scope.hostname,data:s.installation}];s.projectWorkloads=[{id:scope.appId,data:s.workload}];return s;}

test("registration input accepts only the exact governance scope and bounded confirmation digest",()=>{
 assert.deepEqual(parse({scope}),{scope});assert.deepEqual(parse({scope,confirmationDigest:"1".repeat(64)},true),{scope,confirmationDigest:"1".repeat(64)});
 for(const bad of [{scope,firebase:{projectId:"wrong"}},{scope,moduleId:"hello"},{scope,verified:true},{scope:{...scope,environment:"preview"}},{scope:{...scope,hostname:"sur.corporate.nixinx.app"}},{scope:{...scope,tenantId:"../other"}}])assert.throws(()=>parse(bad));
 for(const value of [undefined,null,true,123,"x".repeat(64),"a".repeat(63)])assert.throws(()=>parse({scope,confirmationDigest:value},true));
 assert.throws(()=>parse({scope,confirmationDigest:"a".repeat(64)}));
});
test("new plan creates only inactive installation, unique reservation and per-product workload",()=>{
 const s=fixture(),before=JSON.stringify(s),p=prepare(scope,observation,s);
 assert.equal(p.canApply,true);assert.equal(p.alreadyRegistered,false);assert.equal(p.technicalReady,false);assert.equal(p.commercialAuthorized,false);assert.equal(p.writes,0);
 assert.equal(p.mutation.installation.status,"draft");assert.equal(p.mutation.installation.verified,false);assert.equal(p.mutation.installation.dataAuthorizationVerified,false);
 assert.equal(p.mutation.workload.enabled,true);assert.equal(p.mutation.workload.appId,"blueprint");
 assert.deepEqual(Object.keys(p.mutation).sort(),["installation","reservation","workload"]);
 assert.equal(JSON.stringify(s),before);assert.ok(!JSON.stringify(p.mutation).includes("firebase"));
 const denied=evaluateRuntimeAccess({scope,moduleId:"hello"},{installation:p.mutation.installation,tenant:s.tenant,app:s.app,license:{appId:"blueprint",tenantId:"norte",status:"active",validUntil:null,graceDays:0,modules:["hello"]},module:{appId:"blueprint",moduleId:"hello",status:"active",verified:true}},Date.now(),1);
 assert.equal(denied.allowed,false);
});
test("repeat registration preserves policy; a newer observed release requires reconciliation",()=>{
 const s=registered();Object.assign(s.installation,{status:"active",verified:true,dataAuthorizationVerified:true});const before=JSON.stringify(s);
 assert.equal(prepare(scope,observation,s).alreadyRegistered,true);
 const p=prepare(scope,{...observation,release:{...observation.release,sourceCommit:"b".repeat(40),deploymentId:"dpl_nextrelease123"}},s);
 assert.equal(p.canApply,false);assert.equal(p.alreadyRegistered,false);assert.ok(p.problems.includes("INSTALLATION_RELEASE_CHANGED"));
 assert.deepEqual(p.mutation,{installation:null,reservation:null,workload:null});assert.equal(JSON.stringify(s),before);
});
test("host, installation identifier, project and legacy-record conflicts fail closed",()=>{
 for(const mutate of [
  s=>{s.installation.tenantId="sur";},s=>{s.reservation.hostname="sur.blueprint.nixinx.app";},s=>{delete s.installation.runtimeProtocol;},
  s=>{s.installationMatches.push({id:"sur.blueprint.nixinx.app",data:{}});},s=>{s.projectApps.push({id:"other",data:{}});},
  s=>{s.projectWorkloads.push({id:"other",data:{}});},s=>{s.reservation=undefined;},s=>{s.installation=undefined;},s=>{s.workload=undefined;},
 ]){const s=registered();mutate(s);assert.equal(prepare(scope,observation,s).canApply,false);}
 assert.equal(installationReservationId(scope.installationId),installationReservationId(scope.installationId));
 assert.notEqual(installationReservationId(scope.installationId),installationReservationId("another"));
});
test("disabled workloads and installations are never revived, and malformed status is not coerced",()=>{
 for(const mutate of [s=>{s.workload.enabled=false;},s=>{s.workload.projectId="prj_other123";},s=>{s.workload.projectName="other";},s=>{s.workload.environment="preview";},
  s=>{delete s.workload.runtimeProtocol;},s=>{s.installation.status="disabled";},s=>{s.installation.status=["draft"];},s=>{s.installation.status="terminated";}]){
  const s=registered();mutate(s);const before=JSON.stringify(s);assert.equal(prepare(scope,observation,s).canApply,false);assert.equal(JSON.stringify(s),before);
 }
});
test("missing tenant, product registration, opt-in, catalog module or current release metadata blocks",()=>{
 for(const mutate of [s=>{s.tenant=undefined;},s=>{s.tenant.status="disabled";},s=>{s.app.provisioning.repository="NIXINX-Software/other";},s=>{s.app.status="archived";},s=>{s.modules=[];},s=>{s.modules[0].data.status="retired";},s=>{s.modules[0].data.verified=true;}]){
  const s=fixture();mutate(s);assert.equal(prepare(scope,observation,s).canApply,false);
 }
 for(const mutate of [o=>{delete o.manifest.runtimeContract;},o=>{o.manifest.runtimeContract.protocol="other";},o=>{o.manifest.requirements.accessModes=[];},o=>{o.release.hostname="sur.blueprint.nixinx.app";},o=>{o.release.sourceCommit="invalid";}]){
  const o=structuredClone(observation);mutate(o);assert.equal(prepare(scope,o,fixture()).canApply,false);
 }
});
test("confirmation is deterministic for the observed snapshot and changes with policy or release",()=>{
 const s=fixture(),p=prepare(scope,observation,s);assert.equal(p.confirmationDigest,prepare(scope,structuredClone(observation),structuredClone(s)).confirmationDigest);
 s.tenant.updatedAt="new-generation";assert.notEqual(p.confirmationDigest,prepare(scope,observation,s).confirmationDigest);
 const o=structuredClone(observation);o.release.sourceCommit="b".repeat(40);assert.notEqual(p.confirmationDigest,prepare(scope,o,fixture()).confirmationDigest);
});
test("missing workload requires reconciliation for another installation of the same app, even with a different ID",()=>{
 for(const status of ["draft","active","disabled"]){
  const s=fixture();
  s.existingAppInstallations=[{id:"sur.blueprint.nixinx.app",data:{...scope,installationId:"pilot-sur-blueprint",tenantId:"sur",hostname:"sur.blueprint.nixinx.app",status}}];
  const before=JSON.stringify(s),p=prepare(scope,observation,s);
  assert.equal(p.canApply,false);assert.equal(p.alreadyRegistered,false);
  assert.ok(p.problems.includes("INCOMPLETE_REGISTRATION_REQUIRES_RECONCILIATION"));
  assert.equal(JSON.stringify(s),before,"partial records must not be repaired or disabled");
 }
 const missingSnapshot=fixture();delete missingSnapshot.existingAppInstallations;
 const blocked=prepare(scope,observation,missingSnapshot);
 assert.equal(blocked.canApply,false);assert.ok(blocked.problems.includes("INCOMPLETE_REGISTRATION_REQUIRES_RECONCILIATION"));
});
