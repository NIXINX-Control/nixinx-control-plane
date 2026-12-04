import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
function load(path,dependencies={}){
 const source=fs.readFileSync(new URL("../src/"+path,import.meta.url),"utf8");
 const out=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
 const e={};Function("require","exports",out.outputText)(name=>{if(name==="node:crypto")return {randomBytes:()=>Buffer.alloc(5,1)};if(!(name in dependencies))throw Error(name);return dependencies[name];},e);return e;
}
const {parseRuntimeRequest,workloadMatches,evaluateRuntimeAccess,timestampVersion}=load("lib/runtime-access.ts",{"./lifecycle":load("lib/lifecycle.ts")});
const now=Date.parse("2026-12-04T14:00:00Z");
const scope={installationId:"inst-norte",tenantId:"NORTE",appId:"blueprint",environment:"production",hostname:"norte.blueprint.nixinx.app"};
function fixture(s=scope){
 return {installation:{...s,status:"active",verified:true,accessMode:"individual",dataAuthorizationVerified:true},
 tenant:{status:"active",timeZone:"America/Toronto"},app:{status:"active"},
 license:{appId:s.appId,tenantId:s.tenantId,status:"active",validUntil:null,graceDays:0,modules:["hello"]},
 module:{appId:s.appId,moduleId:"hello",status:"active",verified:true}};
}
const decide=(records,input={scope,moduleId:"hello"})=>evaluateRuntimeAccess(input,records,now,42);
test("accepts exact scope; rejects extra fields, wrong suffix and nonproduction",()=>{
 assert.deepEqual(parseRuntimeRequest({scope,moduleId:"hello"}),{scope,moduleId:"hello"});
 for(const bad of [{...scope,hostname:"sur.corporate.nixinx.app"},{...scope,environment:"preview"},{...scope,tenantId:"../NORTE"},{...scope,firebaseProjectId:"wrong"}])assert.throws(()=>parseRuntimeRequest({scope:bad}));
 assert.throws(()=>parseRuntimeRequest({scope,token:"bad"}));
});
test("workload requires exact verified product project and production subject",()=>{
 const w={appId:"blueprint",enabled:true,environment:"production",projectId:"prj_abc",projectName:"blueprint"};
 const c={owner_id:"team_x",project_id:"prj_abc",sub:"owner:nixinx:project:blueprint:environment:production"};
 assert.equal(workloadMatches("blueprint",w,c,"nixinx","team_x"),true);
 for(const bad of [{...c,owner_id:"other"},{...c,project_id:"prj_wrong"},{...c,sub:c.sub.replace("production","preview")}])assert.equal(workloadMatches("blueprint",w,bad,"nixinx","team_x"),false);
 assert.equal(workloadMatches("blueprint",undefined,c,"nixinx","team_x"),false);
});
test("two installations use same product; pause only affects its assignment",()=>{
 const a=fixture(),s={...scope,tenantId:"SUR",installationId:"inst-sur",hostname:"sur.blueprint.nixinx.app"},b=fixture(s);
 assert.equal(decide(a).allowed,true);a.license.status="suspended";
 assert.equal(decide(a).allowed,false);assert.equal(decide(b,{scope:s,moduleId:"hello"}).allowed,true);
 assert.equal(decide(b).allowed,false);
});
test("no missing or unverified binding, module, tenant, license or disabled app grants",()=>{
 for(const [k,v] of [["verified",false],["dataAuthorizationVerified",false],["installationId","other"],["status","disabled"]]){const r=fixture();r.installation[k]=v;assert.equal(decide(r).allowed,false);}
 for(const key of ["tenant","app","license","module","installation"]){const r=fixture();r[key]=undefined;assert.equal(decide(r).allowed,false);}
 const r=fixture();r.license.modules=[];assert.equal(decide(r).allowed,false);
});
test("lease is bounded at scheduled suspension and grace/expiry",()=>{
 const r=fixture();r.license.suspensionAt=new Date(now+1234).toISOString();assert.equal(decide(r).expiresAtMs,now+1234);
 delete r.license.suspensionAt;r.license.validUntil=new Date(now+500).toISOString();assert.equal(decide(r).expiresAtMs,now+501);
 r.license.status="terminated";assert.equal(decide(r).expiresAtMs,now);
 assert.equal(timestampVersion({seconds:10,nanoseconds:123456000}),10123456);
});
test("runtime decision contains no customer technical data",()=>{
 const r=fixture();r.installation.firebaseProjectId="do-not-return";const d=decide(r);assert.deepEqual(Object.keys(d).sort(),["allowed","decisionVersion","expiresAtMs","issuedAtMs","referenceCode","schemaVersion","scope"]);assert.deepEqual(d.scope,scope);
});
