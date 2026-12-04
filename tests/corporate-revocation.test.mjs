import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

// Execute the production modules with sealed IO, without credentials or cloud writes.
const root=new URL("../",import.meta.url);
const moduleUrl=source=>"data:text/javascript;base64,"+Buffer.from(source).toString("base64");
const compile=path=>ts.transpileModule(fs.readFileSync(new URL(path,root),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const versionUrl=moduleUrl(compile("src/lib/corporate-decision-version.ts"));
const {corporateDecisionVersion:version,isCorporateDecisionVersion:isVersion,shouldApplyCorporateDecision:apply}=await import(versionUrl);
const {propagateCorporatePause:propagate}=await import(moduleUrl(compile("src/lib/corporate-license-propagation.ts").replace('import "server-only";','').replaceAll('"@/lib/corporate-decision-version"',JSON.stringify(versionUrl))));
const older=version({seconds:1_800_000_000,nanoseconds:1});
const newer=version({seconds:1_800_000_000,nanoseconds:2});

test("decision versions preserve nanoseconds and sort across second boundaries",()=>{
 assert.equal(version({seconds:1,nanoseconds:2}),"000000000001:000000002");
 assert.ok(older<newer);
 assert.ok(version({seconds:999,nanoseconds:999_999_999})<version({seconds:1000,nanoseconds:0}));
 for(const timestamp of [{seconds:-1,nanoseconds:0},{seconds:1.1,nanoseconds:0},{seconds:1_000_000_000_000,nanoseconds:0},{seconds:1,nanoseconds:-1},{seconds:1,nanoseconds:1_000_000_000},{seconds:1,nanoseconds:0.1},{seconds:NaN,nanoseconds:0}])assert.throws(()=>version(timestamp),/INVALID_DECISION_TIME/);
 for(const invalid of [null,1,"",older+"\n",older+" ","1800000000:000000001",older.replace(":","-")])assert.equal(isVersion(invalid),false,String(invalid));
});

test("newer decisions replace old decisions; an old grant cannot undo a suspension",()=>{
 assert.equal(apply({active:false,decisionVersion:older},{active:true,decisionVersion:newer}),true);
 assert.equal(apply({active:true,decisionVersion:older},{active:false,decisionVersion:newer}),true);
 assert.equal(apply({active:false,decisionVersion:newer},{active:true,decisionVersion:older}),false);
 assert.equal(apply({active:true,decisionVersion:newer},{active:false,decisionVersion:older}),false);
});

test("denial wins a tied decision and replays never extend the lease",()=>{
 assert.equal(apply({active:true,decisionVersion:newer},{active:false,decisionVersion:newer}),true);
 assert.equal(apply({active:false,decisionVersion:newer},{active:true,decisionVersion:newer}),false);
 for(const active of [true,false])assert.equal(apply({active,decisionVersion:newer},{active,decisionVersion:newer}),false);
 assert.equal(apply(undefined,{active:false,decisionVersion:newer}),true);
 assert.equal(apply({active:true},{active:false,decisionVersion:newer}),true);
 assert.throws(()=>apply({decisionVersion:"corrupt"},{active:true,decisionVersion:newer}),/INVALID_STORED_DECISION_VERSION/);
 assert.throws(()=>apply(undefined,{active:true,decisionVersion:"invalid"}),/INVALID_DECISION_VERSION/);
});

const target={id:"nelcy_corporate",tenantId:"nelcy",appId:"corporate"};
const environment={VERCEL_ENV:"production",NIXINX_CONTROL_CORPORATE_PRODUCTION_HOSTNAME:"nelcy.corporate.nixinx.app",NIXINX_CONTROL_CORPORATE_PRODUCTION_TENANT_ID:"nelcy",NIXINX_CONTROL_CORPORATE_FIREBASE_PROJECT_ID:"nelcy-corporate-group",NIXINX_CONTROL_CORPORATE_ORG_ID:"org_fixture",NIXINX_CONTROL_CORPORATE_LEASE_WRITER_URL:"https://corporate-writer-fixture.a.run.app",NIXINX_CONTROL_CORPORATE_PRODUCTION_TOKEN:"fixture-only-no-live-credential-"+"x".repeat(32)};
const binding={tenantId:"nelcy",appId:"corporate",hostname:"nelcy.corporate.nixinx.app",environment:"production",firebaseProjectId:"nelcy-corporate-group",orgId:"org_fixture",verified:true};
const success=async()=>({ok:true,json:async()=>({allowed:false,decisionVersion:newer})});
const forbidden=async()=>{assert.fail("Unexpected external call");};

test("propagation requires the production Corporate target and fixed verified project",async()=>{
 for(const changed of [{appId:"supply"},{tenantId:"other"},{id:"other_corporate"}])assert.equal((await propagate({...target,...changed},forbidden,environment,forbidden)).reason,"CORPORATE_SCOPE_UNVERIFIED");
 for(const changed of [{VERCEL_ENV:"preview"},{NIXINX_CONTROL_CORPORATE_PRODUCTION_TENANT_ID:"other"},{NIXINX_CONTROL_CORPORATE_PRODUCTION_HOSTNAME:"other.corporate.nixinx.app"},{NIXINX_CONTROL_CORPORATE_FIREBASE_PROJECT_ID:"other-project"},{NIXINX_CONTROL_CORPORATE_ORG_ID:"../invalid"}])assert.equal((await propagate(target,forbidden,{...environment,...changed},forbidden)).reason,"CORPORATE_SCOPE_UNVERIFIED");
});

test("unconfigured credentials and untrusted writer URLs never trigger a request",async()=>{
 for(const token of [undefined,"short"])assert.equal((await propagate(target,forbidden,{...environment,NIXINX_CONTROL_CORPORATE_PRODUCTION_TOKEN:token},forbidden)).reason,"CORPORATE_WRITER_UNCONFIGURED");
 for(const url of ["http://writer.a.run.app","https://attacker.example","https://writer.a.run.app/path","https://writer.a.run.app?token=x","https://user:password@writer.a.run.app","https://writer.a.run.app.attacker.example"]){
  assert.equal((await propagate(target,forbidden,{...environment,NIXINX_CONTROL_CORPORATE_LEASE_WRITER_URL:url},forbidden)).reason,"CORPORATE_WRITER_URL_INVALID",url);
 }
});

test("every installation binding must match before propagation",async()=>{
 for(const changed of [undefined,{...binding,verified:false},{...binding,tenantId:"other"},{...binding,appId:"supply"},{...binding,environment:"preview"},{...binding,hostname:"other.corporate.nixinx.app"},{...binding,firebaseProjectId:"other-project"},{...binding,orgId:"other_org"}])assert.equal((await propagate(target,async()=>changed,environment,forbidden)).reason,"CORPORATE_INSTALLATION_UNVERIFIED");
});

test("callback sends only a reconcile request and accepts an explicit versioned denial",async()=>{
 let requests=0;
 const fetcher=async(url,options)=>{
  requests++;
  assert.equal(String(url),environment.NIXINX_CONTROL_CORPORATE_LEASE_WRITER_URL+"/reconcile");
  assert.equal(options.method,"POST");assert.equal(options.body,"{}");assert.equal(options.redirect,"error");assert.equal(options.cache,"no-store");assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.headers.Authorization,"Bearer "+environment.NIXINX_CONTROL_CORPORATE_PRODUCTION_TOKEN);
  return success();
 };
 assert.deepEqual(await propagate(target,async hostname=>{assert.equal(hostname,binding.hostname);return binding;},environment,fetcher),{status:"propagated",decisionVersion:newer});
 assert.equal(requests,1);
});

test("network, writer, malformed response and read failures remain pending",async()=>{
 for(const [fetcher,reason] of [[async()=>({ok:false}),"CORPORATE_WRITER_UNAVAILABLE"],[async()=>{throw Error("network");},"CORPORATE_PROPAGATION_UNAVAILABLE"],[async()=>({ok:true,json:async()=>{throw Error("malformed JSON");}}),"CORPORATE_PROPAGATION_UNAVAILABLE"]])assert.deepEqual(await propagate(target,async()=>binding,environment,fetcher),{status:"pending",reason});
 for(const body of [{allowed:true,decisionVersion:newer},{allowed:false},{allowed:false,decisionVersion:"invalid"},null])assert.deepEqual(await propagate(target,async()=>binding,environment,async()=>({ok:true,json:async()=>body})),{status:"pending",reason:"CORPORATE_REVOCATION_UNCONFIRMED"});
 assert.deepEqual(await propagate(target,async()=>{throw Error("installation unavailable");},environment,forbidden),{status:"pending",reason:"CORPORATE_PROPAGATION_UNAVAILABLE"});
});

const lifecycleUrl=moduleUrl(compile("src/lib/lifecycle.ts"));
const catalogUrl=moduleUrl(compile("src/lib/catalog.ts"));
let fixtureSequence=0;
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
async function routeFixture({appId="corporate",previousStatus="active",rejectCommit=false,auditFailure=false,retries=0,propagation={status:"propagated",decisionVersion:newer}}={}){
 const events=[],auditUpdates=[],licenseWrites=[];
 let committed=false;
 const previous={...binding,appId,status:previousStatus,pausedImmediately:previousStatus==="suspended",suspensionAt:null};
 const db={collection(collection){return {doc(id="audit-fixture"){return {collection,id,get:async()=>{assert.equal(collection,"appInstallations");events.push("binding-read");return {data:()=>binding};},update:async value=>{assert.equal(collection,"audit");events.push("audit-update");if(auditFailure)throw Error("audit unavailable");auditUpdates.push(value);}};}};},async runTransaction(callback){
  let result;
  for(let attempt=0;attempt<=retries;attempt++){
   events.push("transaction");
   result=await callback({get:async ref=>({exists:true,data:()=>ref.collection==="tenants"?{timeZone:"America/Toronto"}:previous}),update:(_ref,value)=>{events.push("license-update");licenseWrites.push(value);},create:()=>events.push("audit-create")});
   if(attempt<retries)events.push("retry");
  }
  if(rejectCommit)throw Error("commit rejected");
  committed=true;events.push("commit");return result;
 }};
 const key="__corporateRevocationFixture"+(++fixtureSequence);
 globalThis[key]={ApiError,db,adminUser:async()=>"fixture-admin",identifier:value=>value,str:value=>value,ok:value=>({status:200,value}),fail:error=>({status:error.status??500,error:error.message}),propagateCorporatePause:async(target,read)=>{
  assert.equal(committed,true,"Propagation must follow the completed transaction");
  assert.deepEqual(target,{id:"nelcy_corporate",tenantId:"nelcy",appId:"corporate"});
  events.push("propagate");assert.deepEqual(await read(binding.hostname),binding);return propagation;
 }};
 const server=moduleUrl("const f=globalThis."+key+";export const {ApiError,db,adminUser,identifier,str,ok,fail,propagateCorporatePause}=f;");
 const source=compile("src/app/api/admin/licenses/[id]/route.ts").replaceAll('"@/lib/server"',JSON.stringify(server)).replaceAll('"@/lib/corporate-license-propagation"',JSON.stringify(server)).replaceAll('"@/lib/lifecycle"',JSON.stringify(lifecycleUrl)).replaceAll('"@/lib/catalog"',JSON.stringify(catalogUrl));
 const {PATCH}=await import(moduleUrl(source));delete globalThis[key];
 return {events,auditUpdates,licenseWrites,call:status=>PATCH({json:async()=>({status,reason:"Acceptance fixture"})},{params:Promise.resolve({id:"nelcy_"+appId})})};
}

test("license callback runs once after commit even when Firestore retries the transaction",async()=>{
 const fixture=await routeFixture({retries:1});
 const result=await fixture.call("pause_now");
 assert.equal(result.status,200);assert.equal(result.value.status,"suspended");assert.equal(result.value.pausedImmediately,true);
 assert.deepEqual(result.value.propagation,{status:"propagated",decisionVersion:newer});
 assert.deepEqual(fixture.events,["transaction","license-update","audit-create","retry","transaction","license-update","audit-create","commit","propagate","binding-read","audit-update"]);
 assert.deepEqual(fixture.auditUpdates,[{propagation:result.value.propagation}]);
});

test("failed license commit never propagates or reports success",async()=>{
 const fixture=await routeFixture({rejectCommit:true});
 assert.equal((await fixture.call("pause_now")).status,500);
 assert.ok(!fixture.events.includes("propagate"));assert.equal(fixture.auditUpdates.length,0);
});

test("pending propagation preserves the committed suspension and returns an honest status",async()=>{
 const propagation={status:"pending",reason:"CORPORATE_WRITER_UNAVAILABLE"};
 const fixture=await routeFixture({propagation});
 const result=await fixture.call("pause_now");
 assert.equal(result.status,200);assert.equal(result.value.status,"suspended");assert.deepEqual(result.value.propagation,propagation);
 assert.equal(fixture.licenseWrites.length,1);assert.equal(fixture.licenseWrites[0].status,"suspended");
});

test("postcommit audit failure cannot undo or misreport the committed suspension",async()=>{
 const fixture=await routeFixture({auditFailure:true}),original=console.error;
 console.error=()=>{};
 try{const result=await fixture.call("pause_now");assert.equal(result.status,200);assert.equal(result.value.status,"suspended");assert.equal(result.value.propagation.status,"propagated");}
 finally{console.error=original;}
 assert.equal(fixture.licenseWrites.length,1);
});

test("other applications, scheduled suspension and resumption do not call the Corporate writer",async()=>{
 for(const [options,status] of [[{appId:"supply"},"pause_now"],[{},"suspended"],[{previousStatus:"suspended"},"resume_now"]]){
  const fixture=await routeFixture(options),result=await fixture.call(status);
  assert.equal(result.status,200);assert.ok(!fixture.events.includes("propagate"));assert.equal(result.value.propagation,undefined);
 }
});
