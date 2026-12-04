import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as crypto from "node:crypto";
import ts from "typescript";

const root=new URL("../",import.meta.url);
const scope={installationId:"pilot-norte-blueprint",tenantId:"norte",appId:"blueprint",environment:"production",hostname:"norte.blueprint.nixinx.app"};
const input={appId:"blueprint",repository:"NIXINX-Software/nixinx-blueprint",vercelProjectId:"prj_blueprint123"};
const app={status:"active",provisioning:{...input,sourceCommit:"b".repeat(40),deploymentId:"dpl_oldbinding123"}};
const commit="a".repeat(40),deploymentId="dpl_blueprint123",team="team_fixture123";
const manifest={applicationId:"blueprint",applicationName:"Blueprint",modules:[{id:"hello",name:"Hello"}]};
class DiscoveryUnavailable extends Error{}
function fixtures(){return {
 project:{id:input.vercelProjectId,accountId:team,name:"blueprint",link:{type:"github",org:"NIXINX-Software",repo:"nixinx-blueprint",productionBranch:"main"},targets:{production:{id:deploymentId}}},
 alias:{alias:scope.hostname,projectId:input.vercelProjectId,deploymentId,deployment:{id:deploymentId},redirect:null,deletedAt:null},
 deployment:{id:deploymentId,projectId:input.vercelProjectId,target:"production",readyState:"READY",gitSource:{sha:commit}},
 discovery:{sourceCommit:commit,release:{sourceCommit:commit,deploymentId},manifest},
};}
async function withProvider(fn){
 const f=fixtures(),requests=[],discoveryInputs=[];let readFailure,credentialsFailure;
 const mocks={"server-only":{},"node:crypto":crypto,
  "src/lib/product-discovery-provider":{DiscoveryUnavailable,discoverProduct:async value=>{discoveryInputs.push(structuredClone(value));return structuredClone(f.discovery);}},
  "src/lib/provider-connections":{providerTeam:()=>team,getProviderToken:async provider=>{assert.equal(provider,"vercel");if(credentialsFailure)throw Error("provider-secret");return "fixture-not-a-real-token";}},
 };
 const cache=new Map();function load(id){
  if(mocks[id])return mocks[id];if(cache.has(id))return cache.get(id);
  const output=ts.transpileModule(fs.readFileSync(new URL(id+".ts",root),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};cache.set(id,exports);Function("require","exports",output)(name=>load(name.startsWith(".")?path.posix.normalize(path.posix.join(path.posix.dirname(id),name)):name),exports);return exports;
 }
 const previous=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  const u=new URL(url);assert.equal(u.origin,"https://api.vercel.com");assert.equal(u.searchParams.get("teamId"),team);
  assert.equal(options.method,"GET");assert.equal(options.body,undefined);assert.equal(options.redirect,"error");assert.equal(options.cache,"no-store");
  assert.equal(options.headers.Authorization,"Bearer fixture-not-a-real-token");assert.ok(options.signal instanceof AbortSignal);requests.push(u.pathname);
  if(readFailure==="transport")throw Error("network includes provider-secret");
  if(readFailure==="http")return {ok:false,json:async()=>{throw Error("must not read provider-secret body");}};
  if(readFailure==="json")return {ok:true,json:async()=>{throw Error("invalid provider-secret JSON");}};
  if(readFailure==="shape")return {ok:true,json:async()=>[]};
  const value=u.pathname==="/v9/projects/"+input.vercelProjectId?f.project:u.pathname==="/v4/aliases/"+scope.hostname?f.alias:u.pathname==="/v13/deployments/"+deploymentId?f.deployment:undefined;
  assert.ok(value,"unexpected provider read");return {ok:true,json:async()=>structuredClone(value)};
 };
 try{return await fn({f,requests,discoveryInputs,observe:load("src/lib/runtime-installation-provider").observeRuntimeProduct,
  failReads:value=>{readFailure=value;},failCredentials:()=>{credentialsFailure=true;}});}finally{globalThis.fetch=previous;}
}

test("provider derives the binding from the registered product and accepts only exact current production alias",()=>withProvider(async({observe,requests,discoveryInputs})=>{
 const result=await observe(scope,app);
 assert.deepEqual(discoveryInputs,[input]);assert.deepEqual(requests.sort(),["/v13/deployments/"+deploymentId,"/v4/aliases/"+scope.hostname,"/v9/projects/"+input.vercelProjectId].sort());
 assert.deepEqual(result.release,{sourceCommit:commit,deploymentId,hostname:scope.hostname});
 assert.deepEqual(result.product,{...input,name:"Blueprint",projectName:"blueprint"});
 assert.ok(!JSON.stringify(result).includes("fixture-not-a-real-token"));
 // A previous P02 commit is not mistaken for the current product release.
 assert.notEqual(result.release.sourceCommit,app.provisioning.sourceCommit);
}));
test("provider blocks project, account, main branch, current target, hostname and release mismatches",async()=>{
 const mutations=[
  f=>{f.project.id="prj_other123";},f=>{f.project.accountId="team_other123";},f=>{f.project.name="wrong/name";},
  f=>{f.project.link.repo="other-repo";},f=>{f.project.link.productionBranch="preview";},f=>{f.project.link=null;},
  f=>{f.project.targets.production.id="dpl_other123";},f=>{f.project.targets.production=null;},
  f=>{f.alias.alias="sur.blueprint.nixinx.app";},f=>{f.alias.projectId="prj_other123";},f=>{f.alias.deploymentId="dpl_other123";},
  f=>{f.alias.deployment.id="dpl_other123";},f=>{f.alias.deployment="invalid";},f=>{f.alias.redirect="https://unrelated.test";},
  f=>{f.alias.deletedAt=123;},f=>{f.alias.microfrontends={defaultApp:{projectId:"prj_other123"}};},
  f=>{f.deployment.id="dpl_other123";},f=>{f.deployment.projectId="prj_other123";},f=>{f.deployment.target="preview";},
  f=>{f.deployment.readyState="BUILDING";},f=>{f.deployment.gitSource.sha="b".repeat(40);},
 ];
 for(const mutate of mutations)await withProvider(async({f,observe})=>{mutate(f);await assert.rejects(()=>observe(scope,app),/HOSTNAME_RELEASE_BINDING_UNVERIFIED/);});
});
test("provider rejects missing or inconsistent discovered release before supplemental reads",async()=>{
 for(const mutate of [f=>{f.discovery.release=null;},f=>{f.discovery.release.sourceCommit="b".repeat(40);}])await withProvider(async({f,observe,requests})=>{
  mutate(f);await assert.rejects(()=>observe(scope,app),/PRODUCTION_RELEASE_UNVERIFIED/);assert.equal(requests.length,0);
 });
});
test("invalid or unregistered product cannot redirect any discovery request",async()=>{
 for(const invalid of [undefined,{...app,status:"draft"},{...app,provisioning:{...app.provisioning,repository:"https://attacker.test/repo"}},
  {...app,provisioning:{...app.provisioning,vercelProjectId:"../../projects/other"}}])await withProvider(async({observe,requests,discoveryInputs})=>{
  await assert.rejects(()=>observe(scope,invalid));assert.equal(discoveryInputs.length,0);assert.equal(requests.length,0);
 });
});
test("transport, HTTP, invalid JSON and credentials produce sanitized availability errors",async()=>{
 for(const reason of ["transport","http","json","shape","credentials"])await withProvider(async({observe,failReads,failCredentials})=>{
  if(reason==="credentials")failCredentials();else failReads(reason);
  await assert.rejects(()=>observe(scope,app),error=>error instanceof DiscoveryUnavailable&&!error.message.includes("provider-secret"));
 });
});
