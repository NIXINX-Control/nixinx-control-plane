import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
function load(path,dependencies={}){
 const source=fs.readFileSync(new URL("../src/"+path,import.meta.url),"utf8");
 const out=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
 const e={};Function("require","exports",out.outputText)(name=>{if(name==="node:crypto")return {randomBytes:()=>Buffer.alloc(5,1)};if(!(name in dependencies))throw Error(name);return dependencies[name];},e);return e;
}
const lifecycle=load("lib/lifecycle.ts");
const {parseRuntimeRequest,workloadMatches,evaluateRuntimeAccess,timestampVersion}=load("lib/runtime-access.ts",{"./lifecycle":lifecycle});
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
test("license status rejects malformed values without coercion and preserves valid lifecycle states",()=>{
 for(const status of [["active"],["trial"],["grace"],[],{},true,false,0,null,undefined,"","ACTIVE","pending","suspended","terminated"]){
  const r=fixture();r.license.status=status;
  const decision=decide(r);
  assert.equal(decision.allowed,false,JSON.stringify({status}));
  assert.equal(decision.expiresAtMs,now);
 }
 for(const status of ["active","trial","grace"]){
  const r=fixture();r.license.status=status;
  assert.equal(decide(r).allowed,true,status);
 }
});
test("malformed override dates fail closed without coercing policy values",()=>{
 for(const overrideUntil of [2099,0,true,{},["2099-01-01T00:00:00.000Z"],"","not-a-date"]){
  for(const validUntil of [new Date(now-1).toISOString(),new Date(now+60_000).toISOString(),null]){
   const r=fixture();Object.assign(r.license,{validUntil,overrideUntil});
   const decision=decide(r);
   assert.equal(decision.allowed,false,JSON.stringify({validUntil,overrideUntil}));
   assert.equal(decision.expiresAtMs,now);
  }
 }
});
test("a valid string override preserves lifecycle access and inclusive expiry",()=>{
 const r=fixture();r.license.validUntil=new Date(now-1).toISOString();
 r.license.overrideUntil=new Date(now+1234).toISOString();
 assert.equal(lifecycle.accessDecision(r.license,new Date(now),"hello",r.tenant.timeZone).allowed,true);
 assert.equal(decide(r).allowed,true);
 assert.equal(decide(r).expiresAtMs,now+1235);
 assert.equal(lifecycle.accessDecision(r.license,new Date(now+1235),"hello",r.tenant.timeZone).allowed,false);
 r.license.overrideUntil=new Date(now-1).toISOString();
 assert.equal(decide(r).allowed,false);
});
test("absent and null overrides preserve valid, indefinite and expired licenses",()=>{
 for(const {validUntil,allowed} of [{validUntil:null,allowed:true},{validUntil:new Date(now+60_000).toISOString(),allowed:true},{validUntil:new Date(now-1).toISOString(),allowed:false}]){
  for(const present of [false,true]){
   const r=fixture();r.license.validUntil=validUntil;
   if(present)r.license.overrideUntil=null;
   assert.equal(lifecycle.accessDecision(r.license,new Date(now),"hello",r.tenant.timeZone).allowed,allowed);
   assert.equal(decide(r).allowed,allowed);
  }
 }
});
test("runtime decision contains no customer technical data",()=>{
 const r=fixture();r.installation.firebaseProjectId="do-not-return";const d=decide(r);assert.deepEqual(Object.keys(d).sort(),["allowed","decisionVersion","expiresAtMs","issuedAtMs","referenceCode","schemaVersion","scope"]);assert.deepEqual(d.scope,scope);
});
