import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as crypto from "node:crypto";
import ts from "typescript";

// Execute the actual routes and shared service with isolated IO. Transactions
// stage changes until commit and serialize conflicting callers; no cloud IO.
const root=new URL("../",import.meta.url);
const scope={installationId:"pilot-norte-blueprint",tenantId:"norte",appId:"blueprint",environment:"production",hostname:"norte.blueprint.nixinx.app"};
const release={sourceCommit:"a".repeat(40),deploymentId:"dpl_blueprint123",hostname:scope.hostname};
const product={appId:"blueprint",name:"Blueprint",repository:"NIXINX-Software/nixinx-blueprint",vercelProjectId:"prj_blueprint123",projectName:"blueprint"};
const manifest={schemaVersion:1,applicationId:"blueprint",applicationName:"Blueprint",source:"src/modules/manifest.ts",moduleSource:"modules",modules:[{id:"hello",name:"Hello"}],
 runtimeContract:{schemaVersion:1,protocol:"nixinx-runtime-v1",registration:"governance-only"},
 requirements:{schemaVersion:1,hosting:"vercel-shared",accessModes:["individual"],dataPlane:["firebase-auth","firestore"]}};
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
class DiscoveryUnavailable extends Error{}
const clone=value=>value===undefined?undefined:structuredClone(value);
const initial=()=>({
 "tenants/norte":{status:"active"},"tenants/sur":{status:"active"},
 "apps/blueprint":{name:"Blueprint",status:"active",provisioning:{repository:product.repository,vercelProjectId:product.vercelProjectId}},
 "appModules/blueprint.hello":{appId:"blueprint",moduleId:"hello",name:"Hello",status:"draft",verified:false},
 "licenses/norte.blueprint":{tenantId:"norte",appId:"blueprint",status:"active",modules:["hello"]},
});
function fakeDb(seed){
 const values=new Map(Object.entries(seed).map(([key,value])=>[key,clone(value)]));
 const events={reads:0,writes:[],queries:[],transactions:0};let tail=Promise.resolve(),automatic=0,afterCommit;
 const snapshot=ref=>({id:ref.id,exists:values.has(ref.path),data:()=>clone(values.get(ref.path))});
 const makeRef=(collection,id)=>({id,path:collection+"/"+id,get:async()=>{events.reads++;return snapshot({id,path:collection+"/"+id});}});
 const collection=name=>({
  doc:id=>makeRef(name,id??"audit_"+(++automatic)),
  where(field,operator,value){assert.equal(operator,"==");return {limit(count){assert.equal(count,name==="appInstallations"&&field==="appId"?1:2);return {collection:name,field,value,count};}};},
 });
 const db={collection,async runTransaction(fn,options){
  const previous=tail;let releaseLock;tail=new Promise(resolve=>{releaseLock=resolve;});await previous;
  const pending=[];events.transactions++;
  const read=target=>{
   events.reads++;
   if(target.path)return snapshot(target);
   assert.equal(target.count,target.collection==="appInstallations"&&target.field==="appId"?1:2);events.queries.push({collection:target.collection,field:target.field,limit:target.count});
   const docs=[...values].filter(([key,value])=>key.split("/")[0]===target.collection&&target.field.split(".").reduce((x,k)=>x?.[k],value)===target.value)
    .slice(0,target.count).map(([key])=>snapshot({id:key.split("/")[1],path:key}));
   return {docs};
  };
  const tx={get:async target=>read(target),getAll:async(...refs)=>refs.map(read),create(ref,data){
   assert.notEqual(options?.readOnly,true,"read-only transaction cannot write");pending.push({path:ref.path,data:clone(data)});
  }};
  try{
   const result=await fn(tx);
   for(const write of pending){assert.ok(!values.has(write.path),"create cannot overwrite "+write.path);assert.equal(pending.filter(x=>x.path===write.path).length,1);}
   for(const write of pending){values.set(write.path,write.data);events.writes.push(write);}
   if(pending.length&&afterCommit){const hook=afterCommit;afterCommit=undefined;hook(values);}
   return result;
  }finally{releaseLock();}
 }};
 return {db,values,events,setAfterCommit:fn=>{afterCommit=fn;}};
}
function harness(seed=initial()){
 const f=fakeDb(seed),calls={auth:0,provider:0};let authorized=true,observation={product,release,manifest},providerError;
 const mocks={
  "server-only":{},
  "node:crypto":crypto,
  "src/lib/server":{db:f.db,ApiError,superadminUser:async()=>{calls.auth++;if(!authorized)throw new ApiError(403,"Forbidden");return "fixture-superadmin";},
   ok:value=>({status:200,value}),fail:error=>({status:error instanceof ApiError?error.status:500,error:error instanceof ApiError?error.message:"Server error"})},
  "src/lib/product-discovery-provider":{DiscoveryUnavailable},
  "src/lib/runtime-installation-provider":{observeRuntimeProduct:async(requested,app)=>{
   calls.provider++;assert.equal(app.provisioning.vercelProjectId,product.vercelProjectId);
   if(providerError)throw providerError;
   return clone({...observation,release:{...observation.release,hostname:requested.hostname}});
  }},
 };
 const cache=new Map();
 function load(id){
  if(mocks[id])return mocks[id];if(cache.has(id))return cache.get(id);
  const source=fs.readFileSync(new URL(id+".ts",root),"utf8");
  const output=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};cache.set(id,exports);
  Function("require","exports",output)(name=>load(name.startsWith("@/")?"src/"+name.slice(2):name.startsWith(".")?path.posix.normalize(path.posix.join(path.posix.dirname(id),name)):name),exports);
  return exports;
 }
 const plan=load("src/app/api/admin/runtime-installations/plan/route").POST;
 const apply=load("src/app/api/admin/runtime-installations/apply/route").POST;
 return {...f,calls,plan,apply,load,setAuthorized:value=>{authorized=value;},setObservation:value=>{observation=clone(value);},setProviderError:value=>{providerError=value;}};
}
function request(body,{raw,headers={}}={}){return new Request("https://control.nixinx.app/api/admin/runtime-installations/plan",{method:"POST",headers:{"content-type":"application/json",...headers},body:raw??JSON.stringify(body)});}
async function production(fn){const previous=process.env.VERCEL_ENV;process.env.VERCEL_ENV="production";try{return await fn();}finally{if(previous===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=previous;}}

test("PLAN/APPLY authenticate before any database/provider IO and preview cannot use the flow",()=>production(async()=>{
 const f=harness();f.setAuthorized(false);
 for(const route of [f.plan,f.apply])assert.equal((await route(request({scope}))).status,403);
 assert.equal(f.calls.auth,2);assert.equal(f.calls.provider,0);assert.equal(f.events.reads,0);assert.equal(f.events.writes.length,0);
 process.env.VERCEL_ENV="preview";f.setAuthorized(true);assert.equal((await f.plan(request({scope}))).status,503);
 assert.equal(f.calls.auth,2);assert.equal(f.events.reads,0);
}));
test("request schema and stream bounds reject caller configuration before provider IO",()=>production(async()=>{
 const f=harness();
 for(const [body,options,status] of [
  [{scope,firebase:{projectId:"customer"}},undefined,400],
  [{scope,repository:product.repository},undefined,400],
  [{scope:{...scope,environment:"preview"}},undefined,400],
  [{scope}, {raw:"{invalid"},400],
  [{scope}, {headers:{"content-type":"text/plain"}},415],
  [{scope}, {headers:{"content-length":"5000"}},413],
  [{scope}, {raw:" ".repeat(4097)},413],
 ])assert.equal((await f.plan(request(body,options))).status,status);
 assert.equal((await f.apply(request({scope,confirmationDigest:"bad"}))).status,400);
 assert.equal(f.calls.provider,0);assert.equal(f.events.reads,0);assert.equal(f.events.writes.length,0);
}));
test("PLAN is read-only; APPLY atomically registers inactive metadata and repeat preserves every policy",()=>production(async()=>{
 const f=harness(),before=clone([...f.values]);
 const plan=await f.plan(request({scope}));assert.equal(plan.status,200);assert.equal(plan.value.canApply,true);
 assert.equal(plan.value.canVerifyRelease,false);assert.ok(!Object.hasOwn(plan.value,"mutation"));
 assert.equal(f.events.writes.length,0);assert.deepEqual([...f.values],before);
 const body={scope,confirmationDigest:plan.value.confirmationDigest};const applied=await f.apply(request(body));
 assert.equal(applied.status,200);assert.equal(applied.value.status,"REGISTERED_INACTIVE");assert.equal(applied.value.writes,4);
 assert.equal(applied.value.readbackVerified,true);assert.equal(applied.value.technicalReady,false);assert.equal(applied.value.commercialAuthorized,false);
 const installation=f.values.get("appInstallations/"+scope.hostname);
 assert.equal(installation.status,"draft");assert.equal(installation.verified,false);assert.equal(installation.dataAuthorizationVerified,false);
 assert.equal(f.values.get("runtimeWorkloads/blueprint").enabled,true);
 assert.deepEqual(f.values.get("licenses/norte.blueprint"),initial()["licenses/norte.blueprint"]);
 assert.deepEqual(f.values.get("appModules/blueprint.hello"),initial()["appModules/blueprint.hello"]);
 assert.deepEqual(f.events.writes.map(write=>write.path.split("/")[0]).sort(),["appInstallations","audit","runtimeInstallationIds","runtimeWorkloads"]);
 assert.equal(f.events.writes.filter(write=>write.path.startsWith("audit/")).length,1);
 const replanned=await f.plan(request({scope}));assert.equal(replanned.value.canVerifyRelease,true);assert.equal(replanned.value.releaseAlreadyVerified,false);
 Object.assign(installation,{status:"active",verified:true,dataAuthorizationVerified:true});
 const existing=clone([...f.values]);const repeat=await f.apply(request(body));
 assert.equal(repeat.value.status,"ALREADY_REGISTERED");assert.equal(repeat.value.writes,0);assert.equal(f.events.writes.length,4);assert.deepEqual([...f.values],existing);
 assert.ok(f.events.queries.every(query=>query.limit===(query.collection==="appInstallations"&&query.field==="appId"?1:2)));
}));
test("changed provider release or concurrent policy invalidates the digest without writes",()=>production(async()=>{
 for(const mutate of [
  f=>f.setObservation({product,manifest,release:{...release,sourceCommit:"b".repeat(40),deploymentId:"dpl_changedrelease123"}}),
  f=>f.values.get("tenants/norte").updatedAt="new-policy-generation",
  f=>f.values.get("tenants/norte").status="disabled",
  f=>f.values.get("appModules/blueprint.hello").status="retired",
  f=>f.values.set("apps/second-app",{status:"active",provisioning:{vercelProjectId:product.vercelProjectId}}),
 ]){
  const f=harness(),plan=await f.plan(request({scope}));mutate(f);
  const result=await f.apply(request({scope,confirmationDigest:plan.value.confirmationDigest}));
  assert.equal(result.status,409);assert.equal(f.events.writes.length,0);assert.ok(!f.values.has("appInstallations/"+scope.hostname));
 }
}));
test("a shared installation ID across two hostnames cannot race into two registrations",()=>production(async()=>{
 const f=harness(),sur={...scope,tenantId:"sur",hostname:"sur.blueprint.nixinx.app"};
 const [northPlan,southPlan]=await Promise.all([f.plan(request({scope})),f.plan(request({scope:sur}))]);
 const results=await Promise.all([f.apply(request({scope,confirmationDigest:northPlan.value.confirmationDigest})),f.apply(request({scope:sur,confirmationDigest:southPlan.value.confirmationDigest}))]);
 assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 assert.equal([...f.values.keys()].filter(key=>key.startsWith("appInstallations/")).length,1);
 assert.equal([...f.values.keys()].filter(key=>key.startsWith("runtimeInstallationIds/")).length,1);assert.equal(f.events.writes.length,4);
}));
test("concurrent exact apply is an idempotent no-op and never resets later disabled policy",()=>production(async()=>{
 const f=harness(),plan=await f.plan(request({scope})),body={scope,confirmationDigest:plan.value.confirmationDigest};
 const results=await Promise.all([f.apply(request(body)),f.apply(request(body))]);
 assert.ok(results.every(result=>result.status===200));assert.deepEqual(results.map(result=>result.value.writes).sort(),[0,4]);assert.equal(f.events.writes.length,4);
 f.values.get("runtimeWorkloads/blueprint").enabled=false;
 const disabled=await f.apply(request(body));assert.equal(disabled.status,409);assert.match(disabled.error,/WORKLOAD_DISABLED/);assert.equal(f.events.writes.length,4);
 assert.equal(f.values.get("runtimeWorkloads/blueprint").enabled,false);
}));
test("an existing registration cannot acknowledge or silently adopt a newer observed release",()=>production(async()=>{
 const f=harness(),plan=await f.plan(request({scope})),body={scope,confirmationDigest:plan.value.confirmationDigest};
 assert.equal((await f.apply(request(body))).status,200);const stored=clone(f.values.get("appInstallations/"+scope.hostname));
 f.setObservation({product,manifest,release:{...release,sourceCommit:"b".repeat(40),deploymentId:"dpl_nextrelease123"}});
 const repeated=await f.apply(request(body));assert.equal(repeated.status,409);assert.match(repeated.error,/INSTALLATION_RELEASE_CHANGED/);
 const changed=await f.plan(request({scope}));assert.equal(changed.value.canApply,false);assert.equal(changed.value.canVerifyRelease,false);
 assert.equal(f.events.writes.length,4);assert.deepEqual(f.values.get("appInstallations/"+scope.hostname),stored);
}));
test("legacy hostname or installation ID conflicts cannot be adopted or overwritten",()=>production(async()=>{
 for(const extra of [
  {['appInstallations/'+scope.hostname]:{...scope,status:"active",verified:true}},
  {"appInstallations/legacy.blueprint.nixinx.app":{...scope,hostname:"legacy.blueprint.nixinx.app",tenantId:"legacy"}},
  {"runtimeWorkloads/blueprint":{appId:"blueprint",environment:"production",projectId:product.vercelProjectId,projectName:"blueprint",enabled:true}},
 ]){
  const f=harness({...initial(),...extra}),before=clone([...f.values]);const plan=await f.plan(request({scope}));
  assert.equal(plan.value.canApply,false);assert.equal((await f.apply(request({scope,confirmationDigest:plan.value.confirmationDigest}))).status,409);
  assert.equal(f.events.writes.length,0);assert.deepEqual([...f.values],before);
 }
}));
test("provider failures return only sanitized 502/409 errors and write nothing",()=>production(async()=>{
 for(const [error,status] of [[new DiscoveryUnavailable("token=secret-provider-body"),502],[Error("secret-provider-binding"),409]]){
  const f=harness();f.setProviderError(error);const result=await f.plan(request({scope}));
  assert.equal(result.status,status);assert.ok(!JSON.stringify(result).includes("secret-provider"));assert.equal(f.events.writes.length,0);
 }
}));
test("independent readback detects a later policy change without claiming rollback",()=>production(async()=>{
 const f=harness(),plan=await f.plan(request({scope}));f.setAfterCommit(values=>{values.get("runtimeWorkloads/blueprint").enabled=false;});
 const result=await f.apply(request({scope,confirmationDigest:plan.value.confirmationDigest}));
 assert.equal(result.status,409);assert.match(result.error,/readback changed/);assert.equal(f.events.writes.length,4);
 assert.ok(f.values.has("appInstallations/"+scope.hostname));assert.equal((await f.plan(request({scope}))).value.canApply,false);
}));
test("registering Norte cannot enable accepted Sur with a different installation ID and no workload",()=>production(async()=>{
 const sur={...scope,installationId:"pilot-sur-blueprint",tenantId:"sur",hostname:"sur.blueprint.nixinx.app"};
 const accepted={schemaVersion:1,runtimeProtocol:"nixinx-runtime-v1",...sur,status:"active",verified:true,
  dataAuthorizationVerified:true,accessMode:"individual",release:{sourceCommit:release.sourceCommit,deploymentId:release.deploymentId}};
 const seed={...initial(),["appInstallations/"+sur.hostname]:accepted,
  "licenses/sur_blueprint":{tenantId:"sur",appId:"blueprint",status:"active",validUntil:null,graceDays:0,modules:["hello"]},
  "appModules/blueprint.hello":{appId:"blueprint",moduleId:"hello",name:"Hello",status:"active",verified:true}};
 for(const insertedAfterPlan of [false,true]){
  const f=harness(insertedAfterPlan?initial():seed);
  const access=f.load("src/lib/runtime-access"),claims={owner_id:"team-fixture",project_id:product.vercelProjectId,
   sub:"owner:nixinx-projects:project:blueprint:environment:production"};
  const plan=await f.plan(request({scope}));
  assert.equal(plan.value.canApply,insertedAfterPlan);
  if(insertedAfterPlan)for(const [key,value] of Object.entries(seed))f.values.set(key,clone(value));
  const records={installation:f.values.get("appInstallations/"+sur.hostname),tenant:f.values.get("tenants/sur"),app:f.values.get("apps/blueprint"),
   license:f.values.get("licenses/sur_blueprint"),module:f.values.get("appModules/blueprint.hello")};
  // Sur already satisfies every installation/license gate. Its absent workload
  // is the only denial, so creating one for Norte would create a real grant.
  assert.equal(access.evaluateRuntimeAccess({scope:sur,moduleId:"hello"},records,Date.now(),1).allowed,true);
  const workloadPermitted=()=>access.workloadMatches("blueprint",f.values.get("runtimeWorkloads/blueprint"),claims,"nixinx-projects","team-fixture");
  assert.equal(workloadPermitted(),false);
  const before=clone([...f.values]);
  const result=await f.apply(request({scope,confirmationDigest:plan.value.confirmationDigest}));
  assert.equal(result.status,409);assert.match(result.error,/INCOMPLETE_REGISTRATION_REQUIRES_RECONCILIATION/);
  assert.equal(f.events.writes.length,0);assert.deepEqual([...f.values],before);
  assert.equal(workloadPermitted(),false);assert.ok(!f.values.has("appInstallations/"+scope.hostname));
  assert.ok(f.events.queries.some(query=>query.collection==="appInstallations"&&query.field==="appId"&&query.limit===1));
 }
}));
test("a normally registered product still accepts a second independent installation without recreating its workload",()=>production(async()=>{
 const f=harness(),northPlan=await f.plan(request({scope}));
 assert.equal((await f.apply(request({scope,confirmationDigest:northPlan.value.confirmationDigest}))).status,200);
 const workload=clone(f.values.get("runtimeWorkloads/blueprint"));
 const sur={...scope,installationId:"pilot-sur-blueprint",tenantId:"sur",hostname:"sur.blueprint.nixinx.app"};
 const queriesBefore=f.events.queries.filter(query=>query.collection==="appInstallations"&&query.field==="appId").length;
 const southPlan=await f.plan(request({scope:sur}));assert.equal(southPlan.value.canApply,true);
 const applied=await f.apply(request({scope:sur,confirmationDigest:southPlan.value.confirmationDigest}));
 assert.equal(applied.status,200);assert.equal(applied.value.writes,3);
 assert.deepEqual(f.values.get("runtimeWorkloads/blueprint"),workload);
 assert.equal(f.events.queries.filter(query=>query.collection==="appInstallations"&&query.field==="appId").length,queriesBefore);
 for(const s of [scope,sur]){
  const installation=f.values.get("appInstallations/"+s.hostname);
  assert.equal(installation.tenantId,s.tenantId);assert.equal(installation.status,"draft");
  assert.equal(installation.verified,false);assert.equal(installation.dataAuthorizationVerified,false);
 }
}));
