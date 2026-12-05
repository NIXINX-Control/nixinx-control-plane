import test,{after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import {createHash,randomUUID} from "node:crypto";
import {initializeApp as adminInit,deleteApp as adminDelete} from "firebase-admin/app";
import {getFirestore as adminFirestore} from "firebase-admin/firestore";
import {initializeApp,deleteApp} from "firebase/app";
import {getFirestore,connectFirestoreEmulator,doc,collection,getDocFromServer,getDocsFromServer,setDoc,onSnapshot,terminate} from "firebase/firestore";
// Only the existing CI emulator; never allow a managed run.
if(process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8080"&&process.env.FIRESTORE_EMULATOR_HOST!=="localhost:8080")throw Error("LOCAL_EMULATOR_REQUIRED");
const projectId="demo-nixinx-credit-concurrency";
const run=randomUUID().replaceAll("-","");
const admin=adminInit({projectId},"governance-"+run),db=adminFirestore(admin);
const load=(file,deps={})=>{
 const out=ts.transpileModule(fs.readFileSync(new URL("../../src/lib/"+file,import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const e={};Function("exports","require",out)(e,k=>{if(k==="node:crypto")return {createHash};if(!(k in deps))throw Error(k);return deps[k];});return e;
};
const protocol=load("route-governance.ts");
const service=load("route-governance-service.ts",{"./route-governance":protocol});
const {publishEffectiveRoutes}=service;
const lifecycle=load("lifecycle.ts"),catalog=load("catalog.ts");
const effective=load("route-governance-effective.ts",{"./route-governance":protocol,"./lifecycle":lifecycle,"./catalog":catalog});
const declarations=load("route-governance-declarations.ts",{"./route-governance":protocol});
const {materializeCurrentRoutes,materializeVerifiedCurrentRoutes}=load("route-governance-materialize.ts",{"./route-governance":protocol,"./route-governance-service":service,"./route-governance-effective":effective,"./route-governance-declarations":declarations});
const scopes=["north","south"].map(name=>({tenantId:name+"_"+run,productId:"fixture_"+run,installationId:name+"_"+run,siteId:null,hostname:name+"-"+run+".example.com",environment:"production"}));
const clients=[];
function client(label,claims){
 const app=initializeApp({projectId,apiKey:"fixture"},"gov-"+run+"-"+label);
 const store=getFirestore(app);
 connectFirestoreEmulator(store,"127.0.0.1",8080,claims?{mockUserToken:claims}:{});
 clients.push({app,store});return store;
}
function identity(s){return {sub:protocol.technicalUid(s),...protocol.technicalClaims(s)};}
const [north,south]=scopes;
const a=client("north",identity(north)),b=client("south",identity(south)),anonymous=client("anonymous"),wrong=client("wrong",{...identity(north),nxInstallationId:south.installationId});
const denied=e=>e?.code==="permission-denied";
const ref=(store,s)=>doc(store,"routeAuthorizations",s.installationId);
const pub=(scope,routes,expectedRevision)=>publishEffectiveRoutes(db,{scope,routes,expectedRevision,actor:"fixture_"+run,reason:"CI emulator"});
async function observe(store,s,revision){
 return new Promise((resolve,reject)=>{
  let off=()=>{};
  const timer=setTimeout(()=>{off();reject(Error("snapshot timeout"));},15000);
  off=onSnapshot(ref(store,s),{includeMetadataChanges:true},snap=>{
   if(snap.metadata.fromCache||snap.metadata.hasPendingWrites||snap.data()?.revision!==revision)return;
   clearTimeout(timer);off();resolve(snap.data());
  },e=>{clearTimeout(timer);off();reject(e);});
 });
}
after(async()=>{for(const c of clients){await terminate(c.store);await deleteApp(c.app);}await db.terminate();await adminDelete(admin);});
test("actual emulator rules and transaction writer: two installations, suspension/reactivation and denial", {timeout:90000},async()=>{
 // Ephemeral emulator with unique fixture IDs; no managed data or cleanup of existing records.
 for(const s of scopes){
  const row={tenantId:s.tenantId,appId:s.productId,installationId:s.installationId,siteId:null,hostname:s.hostname,environment:s.environment};
  await db.collection("appInstallations").doc(s.hostname).create(row);
  await db.collection("runtimeInstallationIds").doc(createHash("sha256").update(s.installationId).digest("hex")).create(row);
  await db.collection("tenants").doc(s.tenantId).create({fixture:true});
 }
 await db.collection("apps").doc(north.productId).create({fixture:true});
 await db.collection("runtimeWorkloads").doc(north.productId).create({fixture:true});
 await db.collection("licenses").doc(north.tenantId).create({fixture:true});
 assert.deepEqual(await pub(north,["/","/portal/*"],null),{revision:1,changed:true,writes:2});
 assert.deepEqual(await pub(south,["/"],null),{revision:1,changed:true,writes:2});
 assert.equal((await getDocFromServer(ref(a,north))).data().revision,1);
 assert.equal((await getDocFromServer(ref(b,south))).data().revision,1);
 await assert.rejects(getDocFromServer(ref(a,south)),denied);
 await assert.rejects(getDocFromServer(ref(b,north)),denied);
 await assert.rejects(getDocFromServer(ref(anonymous,north)),denied);
 await assert.rejects(getDocFromServer(ref(wrong,south)),denied);
 await assert.rejects(getDocsFromServer(collection(a,"routeAuthorizations")),denied);
 await assert.rejects(getDocFromServer(doc(a,"licenses",north.tenantId)),denied);
 await assert.rejects(setDoc(ref(a,north),{routes:["/*"]}),denied);
 const pause=observe(a,north,2);await pub(north,[],1);
 assert.deepEqual((await pause).routes,[]);
 assert.equal((await getDocFromServer(ref(b,south))).data().revision,1);
 await assert.rejects(pub(north,["/"],1),/GOVERNANCE_CONFLICT/);
 const resume=observe(a,north,3);await pub(north,["/portal/*"],2);
 assert.deepEqual((await resume).routes,["/portal/*"]);
 assert.deepEqual(await pub(north,["/portal/*"],3),{revision:3,changed:false,writes:0});
 await assert.rejects(pub({...north,tenantId:south.tenantId},[],3),/GOVERNANCE_BINDING/);
});

test("materializer reads current commercial state and explicit declarations atomically; same listener sees partial suspension and reactivation", {timeout:90000},async()=>{
 const id="m_"+run;
 const s={tenantId:id,productId:"product_"+run,installationId:id,siteId:null,hostname:"m-"+run+".example.com",environment:"production"};
 const store=client("materialize",identity(s));
 const row={tenantId:s.tenantId,appId:s.productId,installationId:s.installationId,siteId:null,hostname:s.hostname,environment:s.environment,status:"active",verified:true,accessMode:"individual",dataAuthorizationVerified:true};
 const license=db.collection("licenses").doc(s.tenantId+"_"+s.productId);
 const mk=moduleId=>s.productId+"."+moduleId;
 await db.collection("appInstallations").doc(s.hostname).create(row);
 await db.collection("runtimeInstallationIds").doc(createHash("sha256").update(s.installationId).digest("hex")).create(row);
 await db.collection("tenants").doc(s.tenantId).create({status:"active",timeZone:"America/Toronto"});
 await db.collection("apps").doc(s.productId).create({status:"active"});
 await db.collection("runtimeWorkloads").doc(s.productId).create({appId:s.productId,environment:"production",enabled:true});
 await license.create({tenantId:s.tenantId,appId:s.productId,status:"active",validUntil:null,graceDays:0,modules:["home","portal"]});
 for(const moduleId of ["home","portal","training"])await db.collection("appModules").doc(mk(moduleId)).create({appId:s.productId,moduleId,status:"active",verified:true});
 // Test-only declarations. No candidate physical catalog schema is assumed.
 const declared=async(_tx,scope,rows)=>{
  assert.equal(scope.installationId,s.installationId);assert.equal(rows.length,3);
  return new Map([[mk("home"),["/"]],[mk("portal"),["/portal/*"]],[mk("training"),["/training/*"]]]);
 };
 const runProjection=(reader=declared)=>materializeCurrentRoutes(db,{scope:s,actor:"fixture_"+run,reason:"emulator materialization"},reader);
 const snapshots=[];let failed;let wake=()=>{};
 const off=onSnapshot(ref(store,s),{includeMetadataChanges:true},snap=>{if(snap.exists()&&!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites){snapshots.push(snap.data());wake();}},e=>{failed=e;wake();});
 const until=async revision=>{
  const deadline=Date.now()+15000;
  while(!snapshots.some(x=>x.revision===revision)){
   if(failed)throw failed;
   if(Date.now()>=deadline)throw Error("snapshot timeout");
   await new Promise(resolve=>{const timer=setTimeout(resolve,100);wake=()=>{clearTimeout(timer);resolve();};});
  }
  return snapshots.find(x=>x.revision===revision);
 };
 try{
  assert.deepEqual(await runProjection(),{revision:1,changed:true,writes:2,nextEffectiveChangeAtMs:null});
  assert.deepEqual((await until(1)).routes,["/","/portal/*"]);
  await license.update({modules:["home"]});
  await runProjection();assert.deepEqual((await until(2)).routes,["/"]);
  await assert.rejects(runProjection(async()=>new Map([[mk("home"),["/"]]])),/GOVERNANCE_CATALOG_INCOMPLETE/);
  assert.equal((await getDocFromServer(ref(store,s))).data().revision,2);
  await license.update({status:"suspended"});await runProjection();assert.deepEqual((await until(3)).routes,[]);
  await license.update({status:"active",modules:["home","portal"]});await runProjection();assert.deepEqual((await until(4)).routes,["/","/portal/*"]);
  assert.deepEqual(await runProjection(),{revision:4,changed:false,writes:0,nextEffectiveChangeAtMs:null});
  await db.collection("appInstallations").doc(s.hostname).update({dataAuthorizationVerified:false});
  await runProjection();assert.deepEqual((await until(5)).routes,[]);
  assert.equal((await getDocFromServer(ref(b,south))).data().revision,1);
 }finally{off();}
});

test("candidate receipt-backed declarations: missing or stale evidence cannot publish; exact release can materialize", {timeout:90000},async()=>{
 const id="receipt_"+run,s={tenantId:id,productId:"rp_"+run,installationId:id,siteId:null,hostname:"receipt-"+run+".example.com",environment:"production"};
 const release={sourceCommit:"a".repeat(40),deploymentId:"dpl_fixture123"};
 const row={tenantId:s.tenantId,appId:s.productId,installationId:s.installationId,siteId:null,hostname:s.hostname,environment:s.environment,status:"active",verified:true,accessMode:"individual",dataAuthorizationVerified:true,release};
 const installation=db.collection("appInstallations").doc(s.hostname);
 await installation.create(row);await db.collection("runtimeInstallationIds").doc(createHash("sha256").update(s.installationId).digest("hex")).create(row);
 await db.collection("tenants").doc(s.tenantId).create({status:"active",timeZone:"America/Toronto"});
 await db.collection("apps").doc(s.productId).create({status:"active"});
 await db.collection("runtimeWorkloads").doc(s.productId).create({appId:s.productId,environment:"production",enabled:true});
 const license=db.collection("licenses").doc(s.tenantId+"_"+s.productId);
 await license.create({tenantId:s.tenantId,appId:s.productId,status:"active",validUntil:null,graceDays:0,modules:["home","portal"]});
 for(const moduleId of ["home","portal"])await db.collection("appModules").doc(s.productId+"."+moduleId).create({appId:s.productId,moduleId,status:"active",verified:true,verifiedCommit:release.sourceCommit,verifiedDeploymentId:release.deploymentId});
 const receiptId=createHash("sha256").update(id).digest("hex");
 const receipt=db.collection("runtimeReleaseVerifications").doc(receiptId);
 const apply=()=>materializeVerifiedCurrentRoutes(db,{scope:s,actor:"fixture_"+run,reason:"CI receipt-backed candidate",receiptId});
 const projection=db.collection("routeAuthorizations").doc(s.installationId);
 await assert.rejects(apply(),/GOVERNANCE_DECLARATION_UNVERIFIED/);assert.equal((await projection.get()).exists,false);
 const evidence=declarations.prepareRouteDeclarationEvidence(s,{product:{appId:s.productId},release:{...release,hostname:s.hostname},manifest:{applicationId:s.productId,modules:[{id:"home"},{id:"portal"}],routeGovernance:{schemaVersion:1,modules:[{moduleId:"home",routes:["/"]},{moduleId:"portal",routes:["/portal/*"]}]}}});
 // Synthetic receipt, not proof of the existing release verification flow.
 await receipt.create({tenantId:s.tenantId,appId:s.productId,installationId:s.installationId,siteId:null,hostname:s.hostname,environment:s.environment,...release,schemaVersion:1,runtimeProtocol:"nixinx-runtime-v1",operation:"VERIFY_RUNTIME_RELEASE_V1",observationDigest:"b".repeat(64),moduleStateDigest:"c".repeat(64),confirmationDigest:"d".repeat(64),moduleIds:["home","portal"],routeDeclarations:evidence});
 assert.equal((await apply()).revision,1);assert.deepEqual((await projection.get()).data().routes,["/","/portal/*"]);
 await license.update({modules:["home"]});assert.equal((await apply()).revision,2);assert.deepEqual((await projection.get()).data().routes,["/"]);
 await installation.update({release:{...release,sourceCommit:"e".repeat(40)}});
 await assert.rejects(apply(),/GOVERNANCE_DECLARATION_UNVERIFIED/);
 assert.equal((await projection.get()).data().revision,2);
});
