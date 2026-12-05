import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import ts from "typescript";
function load(file,deps={}){
 const out=ts.transpileModule(fs.readFileSync(new URL("../src/lib/"+file,import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const e={};Function("require","exports",out)(n=>{if(n==="node:crypto")return {createHash};if(!(n in deps))throw Error(n);return deps[n];},e);return e;
}
const protocol=load("route-governance.ts"),{prepareRouteDeclarationEvidence,verifiedRoutesFromReceipt}=load("route-governance-declarations.ts",{"./route-governance":protocol});
const scope={tenantId:"NORTE",productId:"blueprint",installationId:"north-bp",siteId:null,hostname:"north.nixinx.site",environment:"production"};
const release={sourceCommit:"a".repeat(40),deploymentId:"dpl_fixture123"};
const row={tenantId:scope.tenantId,appId:scope.productId,installationId:scope.installationId,hostname:scope.hostname,environment:scope.environment};
const observation={product:{appId:scope.productId},release:{...release,hostname:scope.hostname},manifest:{applicationId:scope.productId,modules:[{id:"home"},{id:"portal"}],routeGovernance:{schemaVersion:1,modules:[{moduleId:"portal",routes:["/portal/*","/portal"]},{moduleId:"home",routes:["/"]}]}}};
const evidence=prepareRouteDeclarationEvidence(scope,observation);
const install={...row,release};
const receipt={...row,...release,schemaVersion:1,runtimeProtocol:"nixinx-runtime-v1",operation:"VERIFY_RUNTIME_RELEASE_V1",observationDigest:"b".repeat(64),moduleStateDigest:"c".repeat(64),confirmationDigest:"d".repeat(64),moduleIds:["home","portal"],routeDeclarations:evidence};
const catalog=["home","portal"].map(moduleId=>({id:"blueprint."+moduleId,data:{appId:"blueprint",moduleId,status:"active",verified:true,verifiedCommit:release.sourceCommit,verifiedDeploymentId:release.deploymentId}}));
test("explicit declarations are normalized and bound to exact installation and release",()=>{
 assert.deepEqual(evidence.modules,[{moduleId:"home",routes:["/"]},{moduleId:"portal",routes:["/portal","/portal/*"]}]);
 assert.deepEqual([...verifiedRoutesFromReceipt(scope,install,receipt,catalog)],[["blueprint.home",["/"]],["blueprint.portal",["/portal","/portal/*"]]]);
 assert.equal(prepareRouteDeclarationEvidence(scope,{...observation,manifest:{...observation.manifest,routeGovernance:{schemaVersion:1,modules:[...observation.manifest.routeGovernance.modules].reverse()}}}).digest,evidence.digest);
});
test("legacy receipts, stale release, foreign scope and altered evidence cannot authorize",()=>{
 for(const value of [{...receipt,routeDeclarations:undefined},{...receipt,sourceCommit:"e".repeat(40)},{...receipt,tenantId:"SUR"},{...receipt,routeDeclarations:{...evidence,modules:[{moduleId:"home",routes:["/private"]},evidence.modules[1]]}},{...receipt,moduleIds:["home"]}]){
  assert.throws(()=>verifiedRoutesFromReceipt(scope,install,value,catalog),/GOVERNANCE_DECLARATION_UNVERIFIED/);
 }
 assert.throws(()=>verifiedRoutesFromReceipt(scope,{...install,release:{...release,sourceCommit:"e".repeat(40)}},receipt,catalog));
 assert.throws(()=>verifiedRoutesFromReceipt(scope,install,receipt,[catalog[0]]));
 assert.throws(()=>verifiedRoutesFromReceipt(scope,install,receipt,[catalog[0],{...catalog[1],data:{...catalog[1].data,verifiedCommit:"e".repeat(40)}}]));
});
test("missing, duplicate, invented or overlapping route ownership is denied before evidence",()=>{
 for(const modules of [[{moduleId:"home",routes:["/"]}],[{moduleId:"home",routes:["/"]},{moduleId:"home",routes:[]}],[{moduleId:"home",routes:["/portal/x"]},{moduleId:"portal",routes:["/portal/*"]}],[{moduleId:"home",routes:["/*"]},{moduleId:"portal",routes:[]}]]){
  assert.throws(()=>prepareRouteDeclarationEvidence(scope,{...observation,manifest:{...observation.manifest,routeGovernance:{schemaVersion:1,modules}}}));
 }
 assert.throws(()=>prepareRouteDeclarationEvidence(scope,{...observation,manifest:{...observation.manifest,routeGovernance:undefined}}));
});
test("retirement does not erase ownership or create a second commercial catalog",()=>{
 const retired=[catalog[0],{...catalog[1],data:{...catalog[1].data,status:"retired",verified:false}}];
 assert.equal(verifiedRoutesFromReceipt(scope,install,receipt,retired).size,2);
});

test("candidate declaration module identifiers use existing catalog grammar",()=>{
 const m={...observation.manifest,modules:[{id:"bad-"}],routeGovernance:{schemaVersion:1,modules:[{moduleId:"bad-",routes:["/"]}]}};
 assert.throws(()=>prepareRouteDeclarationEvidence(scope,{...observation,manifest:m}));
});
