import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as crypto from "node:crypto";
import ts from "typescript";

function load(path,dependencies={}){
 const source=fs.readFileSync(new URL("../src/"+path,import.meta.url),"utf8");
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const exports={};
 Function("require","exports",js)(name=>{if(name==="node:crypto")return crypto;if(!(name in dependencies))throw Error("Unexpected dependency: "+name);return dependencies[name];},exports);
 return exports;
}
const governance=load("lib/route-governance.ts");
const declarations=load("lib/route-governance-declarations.ts",{"./route-governance":governance});
const lifecycle=load("lib/lifecycle.ts");
const access=load("lib/runtime-access.ts",{"./lifecycle":lifecycle});
const discovery=load("lib/product-discovery.ts");
const registration=load("lib/runtime-installation-plan.ts",{"./runtime-access":access,"./product-discovery":discovery});
const verification=load("lib/runtime-release-verification.ts",{"./runtime-installation-plan":registration});
const prepare=verification.prepareRuntimeReleaseVerification;
const scope={installationId:"inst-norte",tenantId:"NORTE",appId:"blueprint",environment:"production",hostname:"norte.blueprint.nixinx.app"};
const marker={schemaVersion:1,runtimeProtocol:"nixinx-runtime-v1"};
const observation={
 product:{appId:"blueprint",name:"Blueprint",repository:"NIXINX-Software/nixinx-blueprint",vercelProjectId:"prj_fixture123",projectName:"blueprint"},
 release:{sourceCommit:"a".repeat(40),deploymentId:"dpl_fixture123",hostname:scope.hostname},
 manifest:{schemaVersion:1,applicationId:"blueprint",applicationName:"Blueprint",source:"src/app/page.tsx",moduleSource:"Product manifest",
  runtimeContract:{schemaVersion:1,protocol:"nixinx-runtime-v1",registration:"governance-only"},
  modules:[{id:"hello",name:"Hello"},{id:"reports",name:"Reports"}],
  requirements:{hosting:"vercel-shared",accessModes:["individual"],dataPlane:["firebase-auth","firestore"]}},
};
function fixtureSnapshot(s=scope,o=observation){
 const app={status:"active",name:"Blueprint",provisioning:{repository:o.product.repository,vercelProjectId:o.product.vercelProjectId}};
 const installation={...marker,...s,status:"draft",verified:false,dataAuthorizationVerified:false,accessMode:"individual",
  release:{sourceCommit:o.release.sourceCommit,deploymentId:o.release.deploymentId},createdAt:"2026-12-04T14:00:00.000Z"};
 const workload={...marker,appId:s.appId,environment:s.environment,projectId:o.product.vercelProjectId,projectName:o.product.projectName,enabled:true};
 return {tenant:{status:"active"},app,installation,workload,reservation:{...marker,...s},
  modules:o.manifest.modules.map(module=>({id:s.appId+"."+module.id,data:{appId:s.appId,moduleId:module.id,name:module.name,status:"draft",verified:false}})),
  installationMatches:[{id:s.hostname,data:installation}],projectApps:[{id:s.appId,data:app}],projectWorkloads:[{id:s.appId,data:workload}]};
}
function activeModules(s,o=observation){
 for(const module of s.modules)Object.assign(module.data,{status:"active",verified:true,verifiedCommit:o.release.sourceCommit,verifiedDeploymentId:o.release.deploymentId});
 return s;
}
test("release plan is deterministic, promotes only exact draft modules, and never mutates its inputs",()=>{
 const s=fixtureSnapshot(),original=JSON.stringify(s),p=prepare(scope,observation,s);
 assert.equal(p.canVerifyRelease,true);assert.equal(p.alreadyVerified,false);assert.equal(p.mutation.moduleUpdates.length,2);
 assert.deepEqual(p,prepare(scope,observation,s));assert.equal(JSON.stringify(s),original);
 assert.deepEqual(Object.keys(p.mutation),["moduleUpdates"]);
 for(const update of p.mutation.moduleUpdates)assert.deepEqual(update.data,{status:"active",verified:true,verifiedCommit:observation.release.sourceCommit,verifiedDeploymentId:observation.release.deploymentId});
 const changed=structuredClone(s);changed.modules[0].data.updatedAt="changed";
 assert.notEqual(p.confirmationDigest,prepare(scope,observation,changed).confirmationDigest);
});
test("existing verified modules require the exact commit and deployment; historical states are preserved",()=>{
 const active=activeModules(fixtureSnapshot());
 assert.equal(prepare(scope,observation,active).alreadyVerified,true);
 assert.deepEqual(prepare(scope,observation,active).mutation.moduleUpdates,[]);
 for(const change of [
  {verifiedCommit:"b".repeat(40)},{verifiedDeploymentId:"dpl_different123"},
  {status:"retired"},{status:"disabled"},{status:"draft",verified:false},
  {status:"active",verified:false},{verifiedCommit:undefined},
 ]){
  const s=structuredClone(active);Object.assign(s.modules[0].data,change);
  const p=prepare(scope,observation,s);assert.equal(p.canVerifyRelease,false,JSON.stringify(change));assert.deepEqual(p.mutation.moduleUpdates,[]);
 }
});
test("missing registration, opt-in, wrong release, disabled identity and data/operational flags fail closed",()=>{
 const variants=[
  s=>{s.installation=undefined;s.reservation=undefined;s.installationMatches=[];},
  s=>{s.installation.status="active";},s=>{s.installation.verified=true;},s=>{s.installation.dataAuthorizationVerified=true;},
  s=>{s.installation.accessMode="authenticated-user";},s=>{s.installation.tenantId="SUR";},
  s=>{s.installation.release.sourceCommit="b".repeat(40);},s=>{s.installation.release.deploymentId="dpl_different123";},
  s=>{delete s.installation.release;},s=>{s.reservation=undefined;},s=>{s.workload.enabled=false;},
  s=>{s.workload.projectId="prj_other123";},s=>{s.tenant.status="disabled";},s=>{s.app.provisioning.repository="NIXINX-Software/other";},
  s=>{s.modules[0].data.name="Renamed";},s=>{s.modules[0].data.verifiedCommit=null;},
  s=>{s.modules.pop();},s=>{s.modules.push(structuredClone(s.modules[0]));},
 ];
 for(const variant of variants){const s=fixtureSnapshot();variant(s);const p=prepare(scope,observation,s);assert.equal(p.canVerifyRelease,false);assert.deepEqual(p.mutation.moduleUpdates,[]);}
 const noContract=structuredClone(observation);delete noContract.manifest.runtimeContract;
 assert.ok(prepare(scope,noContract,fixtureSnapshot()).problems.includes("RUNTIME_CONTRACT_NOT_DECLARED"));
 const empty=structuredClone(observation);empty.manifest.modules=[];
 assert.ok(prepare(scope,empty,fixtureSnapshot()).problems.includes("MODULE_MANIFEST_EMPTY"));
});

class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
class DiscoveryUnavailable extends Error{}
const copy=value=>value===undefined?undefined:structuredClone(value);
function routeFixture(s=fixtureSnapshot(),o=observation,spec=scope){
 const state=new Map([
  ["tenants/"+spec.tenantId,copy(s.tenant)],["apps/"+spec.appId,copy(s.app)],
  ["appInstallations/"+spec.hostname,copy(s.installation)],["runtimeWorkloads/"+spec.appId,copy(s.workload)],
  ["runtimeInstallationIds/"+registration.installationReservationId(spec.installationId),copy(s.reservation)],
  ...s.modules.map(module=>["appModules/"+module.id,copy(module.data)]),
  ["licenses/"+spec.tenantId+"."+spec.appId,{tenantId:spec.tenantId,appId:spec.appId,status:"active",modules:["hello","reports"],validUntil:null,graceDays:0}],
 ].filter(([,value])=>value!==undefined));
 const counts={auth:0,provider:0,reads:0,transactions:0,committedWrites:0,attemptedWrites:0};
 const hooks={authorized:true,providerError:null,providerObservation:copy(o),retryMutation:null,afterCommit:null};
 let serial=0;
 const snap=(path,value)=>({id:path.split("/").at(-1),exists:value!==undefined,data:()=>copy(value)});
 const ref=(name,id)=>({path:name+"/"+id,id,get:async()=>{counts.reads++;return snap(name+"/"+id,state.get(name+"/"+id));}});
 const query=(name,field,value,limit=Infinity)=>({name,field,value,limitCount:limit,limit:n=>query(name,field,value,n)});
 const nested=(record,path)=>path.split(".").reduce((value,key)=>value?.[key],record);
 const db={collection:name=>({doc:id=>ref(name,id??"auto-"+(++serial)),where:(field,op,value)=>{assert.equal(op,"==");return query(name,field,value);}}),
  async runTransaction(callback,options){
   counts.transactions++;
   async function attempt(){
    const view=new Map([...state].map(([key,value])=>[key,copy(value)])),writes=[];
    const read=async input=>{
     counts.reads++;assert.equal(writes.length,0,"all transaction reads precede writes");
     if(input.path)return snap(input.path,view.get(input.path));
     return {docs:[...view].filter(([key,value])=>key.startsWith(input.name+"/")&&key.split("/").length===2&&nested(value,input.field)===input.value)
      .slice(0,input.limitCount).map(([key,value])=>snap(key,value))};
    };
    const tx={get:read,getAll:(...refs)=>Promise.all(refs.map(read)),
     update:(ref,data)=>{counts.attemptedWrites++;writes.push({kind:"update",ref,data:copy(data)});},
     create:(ref,data)=>{counts.attemptedWrites++;writes.push({kind:"create",ref,data:copy(data)});}};
    const result=await callback(tx);
    return {result,writes};
   }
   let outcome=await attempt();
   if(!options?.readOnly&&hooks.retryMutation){const change=hooks.retryMutation;hooks.retryMutation=null;change(state);outcome=await attempt();}
   for(const write of outcome.writes){
    assert.equal(Boolean(options?.readOnly),false);
    if(write.kind==="create")assert.equal(state.has(write.ref.path),false,"create must be atomic");
    else assert.equal(state.has(write.ref.path),true);
    state.set(write.ref.path,write.kind==="update"?{...state.get(write.ref.path),...write.data}:write.data);
   }
   counts.committedWrites+=outcome.writes.length;
   if(outcome.writes.length&&hooks.afterCommit){const change=hooks.afterCommit;hooks.afterCommit=null;change(state);}
   return outcome.result;
  }};
 const server={db,ApiError,superadminUser:async()=>{counts.auth++;if(!hooks.authorized)throw new ApiError(403,"Superadmin required");return "staff-fixture";},
  ok:value=>({status:200,value}),fail:error=>({status:error.status??500,error:error.message})};
 const service=load("lib/runtime-installation-service.ts",{
  "server-only":{},"./server":server,"./product-discovery-provider":{DiscoveryUnavailable},
  "./runtime-installation-provider":{observeRuntimeProduct:async(requested,app)=>{counts.provider++;assert.deepEqual(requested,spec);assert.equal(app?.provisioning?.vercelProjectId,o.product.vercelProjectId);
   if(hooks.providerError)throw hooks.providerError;return copy(hooks.providerObservation);}},
  "./runtime-installation-plan":registration,"./runtime-release-verification":verification,
 });
 const route=load("app/api/admin/runtime-installations/verify-release/route.ts",{
  "@/lib/route-governance":governance,"@/lib/route-governance-declarations":declarations,
  "@/lib/server":server,"@/lib/runtime-installation-service":service,"@/lib/runtime-installation-plan":registration,"@/lib/runtime-release-verification":verification,
 });
 const request=body=>new Request("https://control.nixinx.example/api/admin/runtime-installations/verify-release",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
 return {state,counts,hooks,post:body=>route.POST(request(body)),scope:spec,observation:o,
  snapshot:()=>({tenant:copy(state.get("tenants/"+spec.tenantId)),app:copy(state.get("apps/"+spec.appId)),
   installation:copy(state.get("appInstallations/"+spec.hostname)),workload:copy(state.get("runtimeWorkloads/"+spec.appId)),
   reservation:copy(state.get("runtimeInstallationIds/"+registration.installationReservationId(spec.installationId))),
   modules:o.manifest.modules.map(module=>({id:spec.appId+"."+module.id,data:copy(state.get("appModules/"+spec.appId+"."+module.id))})),
   installationMatches:[{id:spec.hostname,data:copy(state.get("appInstallations/"+spec.hostname))}],
   projectApps:[{id:spec.appId,data:copy(state.get("apps/"+spec.appId))}],projectWorkloads:[{id:spec.appId,data:copy(state.get("runtimeWorkloads/"+spec.appId))}]}),
 };
}
async function production(callback){
 const previous=process.env.VERCEL_ENV;process.env.VERCEL_ENV="production";
 try{return await callback();}finally{if(previous===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=previous;}
}
const input=f=>({scope:f.scope,confirmationDigest:prepare(f.scope,f.observation,f.snapshot()).confirmationDigest});
const receipts=f=>[...f.state].filter(([key])=>key.startsWith("runtimeReleaseVerifications/"));
test("route commits exact module verification and an audit/receipt; old and fresh digests replay without extra writes",()=>production(async()=>{
 const f=routeFixture(),body=input(f);
 const preserved=[...f.state].filter(([key])=>!key.startsWith("appModules/"));
 const first=await f.post(body);
 assert.equal(first.status,200);assert.equal(first.value.status,"RELEASE_VERIFIED");assert.equal(first.value.modulesUpdated,2);
 assert.equal(first.value.writes,4);assert.equal(f.counts.committedWrites,4);
 assert.equal(first.value.technicalReady,false);assert.equal(first.value.commercialAuthorized,false);assert.equal(first.value.dataAuthorizationVerified,false);assert.equal(first.value.installationActivated,false);
 for(const [key,value] of preserved)assert.deepEqual(f.state.get(key),value,key);
 for(const module of f.snapshot().modules){assert.equal(module.data.status,"active");assert.equal(module.data.verified,true);assert.equal(module.data.verifiedCommit,observation.release.sourceCommit);assert.equal(module.data.verifiedDeploymentId,observation.release.deploymentId);}
 assert.equal(receipts(f).length,1);assert.equal([...f.state].filter(([key])=>key.startsWith("audit/")).length,1);
 assert.equal((await f.post(body)).value.writes,0);assert.equal((await f.post(input(f))).value.writes,0);
 assert.equal((await f.post({...body,confirmationDigest:"f".repeat(64)})).status,409);assert.equal(f.counts.committedWrites,4);
 const current=f.snapshot();
 const decision=access.evaluateRuntimeAccess({scope,moduleId:"hello"},{...current,module:current.modules[0].data,license:f.state.get("licenses/NORTE.blueprint")},Date.now(),1);
 assert.equal(decision.allowed,false,"release verification must not grant operational access");
}));
test("second installation reuses exact verified product modules and records its own evidence without changing them",()=>production(async()=>{
 const sur={...scope,installationId:"inst-sur",tenantId:"SUR",hostname:"sur.blueprint.nixinx.app"};
 const o={...observation,release:{...observation.release,hostname:sur.hostname}};
 const f=routeFixture(activeModules(fixtureSnapshot(sur,o),o),o,sur),before=copy(f.snapshot().modules);
 const response=await f.post(input(f));assert.equal(response.status,200);assert.equal(response.value.status,"ALREADY_VERIFIED");
 assert.equal(response.value.modulesUpdated,0);assert.equal(response.value.writes,2);assert.deepEqual(f.snapshot().modules,before);
 assert.equal(receipts(f)[0][1].tenantId,"SUR");assert.equal(f.snapshot().installation.status,"draft");
}));
test("no auth and nonproduction reject before provider reads or database writes",()=>production(async()=>{
 const f=routeFixture();f.hooks.authorized=false;
 assert.equal((await f.post(input(f))).status,403);assert.equal(f.counts.provider,0);assert.equal(f.counts.reads,0);assert.equal(f.counts.committedWrites,0);
 process.env.VERCEL_ENV="preview";const p=routeFixture();assert.equal((await p.post(input(p))).status,503);
 assert.equal(p.counts.auth,0);assert.equal(p.counts.provider,0);assert.equal(p.counts.reads,0);
}));
test("client verification flags, config, unknown scope and malformed digests are rejected before discovery",()=>production(async()=>{
 for(const alter of [body=>({...body,verified:true}),body=>({...body,dataAuthorizationVerified:true}),body=>({...body,firebaseConfig:{projectId:"private"}}),
  body=>({...body,scope:{...body.scope,projectId:"client"}}),body=>({...body,confirmationDigest:"bad"})]){
  const f=routeFixture();assert.equal((await f.post(alter(input(f)))).status,400);assert.equal(f.counts.provider,0);assert.equal(f.counts.reads,0);assert.equal(f.counts.committedWrites,0);
 }
}));
test("failed fresh provider observation and a changed deployed release never write catalog records",()=>production(async()=>{
 for(const error of [new DiscoveryUnavailable("Provider offline"),new Error("Binding changed")]){
  const f=routeFixture();f.hooks.providerError=error;
  assert.equal((await f.post(input(f))).status,error instanceof DiscoveryUnavailable?502:409);
  assert.equal(f.counts.transactions,0);assert.equal(f.counts.committedWrites,0);assert.equal(receipts(f).length,0);
 }
 const f=routeFixture();f.hooks.providerObservation.release.sourceCommit="b".repeat(40);
 assert.equal((await f.post(input(f))).status,409);assert.equal(f.counts.committedWrites,0);
}));
test("catalog changes after PLAN invalidate the confirmation digest without any writes",()=>production(async()=>{
 const f=routeFixture(),body=input(f);f.state.get("appModules/blueprint.hello").updatedAt="concurrent edit";
 const response=await f.post(body);assert.equal(response.status,409);assert.match(response.error,/Plan changed/);assert.equal(f.counts.committedWrites,0);
}));
test("a Firestore transaction retry rechecks module retirement and commits none of the earlier attempt",()=>production(async()=>{
 const f=routeFixture(),body=input(f);f.hooks.retryMutation=state=>{state.get("appModules/blueprint.hello").status="retired";};
 const response=await f.post(body);assert.equal(response.status,409);assert.ok(f.counts.attemptedWrites>0);
 assert.equal(f.counts.committedWrites,0);assert.equal(receipts(f).length,0);assert.equal(f.state.get("appModules/blueprint.hello").status,"retired");
 assert.equal(f.state.get("appModules/blueprint.reports").verified,false);
}));
test("receipts cannot reactivate reset modules or override subsequently changed verified state",()=>production(async()=>{
 for(const change of [
  module=>{module.status="retired";},
  module=>{module.updatedAt="changed after receipt";},
  module=>{module.status="draft";module.verified=false;delete module.verifiedCommit;delete module.verifiedDeploymentId;},
 ]){
  const f=routeFixture(),body=input(f);assert.equal((await f.post(body)).status,200);const committed=f.counts.committedWrites;
  change(f.state.get("appModules/blueprint.hello"));
  assert.equal((await f.post(body)).status,409);assert.equal((await f.post(input(f))).status,409);
  assert.equal(f.counts.committedWrites,committed);
 }
}));
test("readback change reports uncertainty while retaining the actual committed receipt and audit",()=>production(async()=>{
 const f=routeFixture(),body=input(f);
 f.hooks.afterCommit=state=>{state.get("runtimeWorkloads/blueprint").enabled=false;};
 const response=await f.post(body);assert.equal(response.status,409);assert.match(response.error,/readback changed/);
 assert.equal(f.counts.committedWrites,4);assert.equal(receipts(f).length,1);assert.equal(f.state.get("appModules/blueprint.hello").verified,true);
 assert.equal(f.snapshot().installation.verified,false);assert.equal(f.snapshot().installation.dataAuthorizationVerified,false);
}));

test("verified route evidence survives exact replay and rejects a changed receipt",()=>production(async()=>{
 const observed=structuredClone(observation);
 observed.manifest.routeGovernance={schemaVersion:1,modules:[
  {moduleId:"hello",routes:["/"]},{moduleId:"reports",routes:["/reports/*"]},
 ]};
 const f=routeFixture(fixtureSnapshot(scope,observed),observed);
 const body=input(f);
 assert.equal((await f.post(body)).status,200);
 const [[key,receipt]]=receipts(f);
 assert.deepEqual(receipt.routeDeclarations.modules,observed.manifest.routeGovernance.modules);
 const writes=f.counts.committedWrites;
 assert.equal((await f.post(body)).status,200);
 f.state.get(key).routeDeclarations.modules[0].routes=[];
 assert.equal((await f.post(body)).status,409);
 assert.equal(f.counts.committedWrites,writes);
}));
