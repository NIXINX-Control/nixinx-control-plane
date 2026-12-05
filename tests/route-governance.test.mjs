import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const source=fs.readFileSync(new URL("../src/lib/route-governance.ts",import.meta.url),"utf8");
const out=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const lib={};Function("exports",out)(lib);
const {parseGovernanceScope,registeredScopeMatches,preparePublication,technicalUid,technicalClaims}=lib;
const scope={tenantId:"NORTE",productId:"blueprint",installationId:"inst-norte",siteId:null,hostname:"norte.nixinx.site",environment:"production"};
const legacy={tenantId:scope.tenantId,appId:scope.productId,installationId:scope.installationId,hostname:scope.hostname,environment:"production"};
test("scope supports registered domains without fixed product suffix",()=>{
 for(const hostname of ["norte.nixinx.site","restaurant.example.com","norte.blueprint.nixinx.app"])assert.equal(parseGovernanceScope({...scope,hostname}).hostname,hostname);
 for(const bad of [{...scope,hostname:"https://norte.example.com"},{...scope,hostname:"norte.example.com:443"},{...scope,hostname:"../foo"},{...scope,environment:"preview"},{...scope,installationId:"../x"},{...scope,extra:true}])assert.throws(()=>parseGovernanceScope(bad));
});
test("registration and reservation must match exact scope including site",()=>{
 assert.equal(registeredScopeMatches(legacy,scope),true);
 assert.equal(registeredScopeMatches({...legacy,siteId:"site-a"},{...scope,siteId:"site-a"}),true);
 for(const row of [{...legacy,installationId:"sur"},{...legacy,appId:"supply"},{...legacy,hostname:"sur.example.com"},{...legacy,siteId:"site-a"},{...legacy,siteId:false},undefined])assert.equal(registeredScopeMatches(row,scope),false);
 assert.equal(registeredScopeMatches(legacy,{...scope,siteId:"site-a"}),false);
 assert.deepEqual(technicalClaims(scope),{nxGovernanceVersion:1,nxInstallationId:"inst-norte"});assert.equal(technicalUid(scope),"nxgov_inst-norte");
});
test("positive list and atomic monotonic revision; exact repeat is no-op",()=>{
 const a=preparePublication(scope,["/portal/*","/"],null,undefined);assert.equal(a.document.revision,1);assert.deepEqual(a.document.routes,["/","/portal/*"]);
 const b=preparePublication(scope,[],1,a.document);assert.equal(b.document.revision,2);assert.deepEqual(b.document.routes,[]);
 const c=preparePublication(scope,["/portal/*"],2,b.document);assert.equal(c.document.revision,3);
 assert.equal(preparePublication(scope,["/portal/*"],3,c.document).changed,false);
 assert.throws(()=>preparePublication(scope,[],1,c.document));
 assert.throws(()=>preparePublication(scope,[],3,undefined));
 assert.throws(()=>preparePublication({...scope,tenantId:"SUR"},[],3,c.document));
});
test("rejects duplicate, ambiguous or overlarge route patterns",()=>{
 for(const routes of [["/*"],["/portal*"],["/portal/../x"],["/portal//x"],["/portal/%2f"],["/a","/a"],["/a?x=1"],[false],Array.from({length:4097},(_,i)=>"/x"+i),Array.from({length:800},(_,i)=>"/"+("x".repeat(995))+i)])assert.throws(()=>preparePublication(scope,routes,null,undefined));
});
test("malformed existing state is never silently overwritten",()=>{
 for(const old of [{schemaVersion:2,scope,revision:1,routes:[]},{schemaVersion:1,scope,revision:0,routes:[]},{schemaVersion:1,scope,revision:1,routes:["/*"]}])assert.throws(()=>preparePublication(scope,[],1,old));
});
