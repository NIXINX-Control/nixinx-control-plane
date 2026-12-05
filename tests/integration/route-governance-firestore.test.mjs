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
const {publishEffectiveRoutes}=load("route-governance-service.ts",{"./route-governance":protocol});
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
