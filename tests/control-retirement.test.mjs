import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const read=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
const compile=p=>ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
test("Vercel non-production requests are denied and production passes unchanged",()=>{
 const api={}; const next={NextResponse:class extends Response{static next(){return "NEXT"}}};
 Function("require","exports",compile("src/middleware.ts"))(name=>{assert.equal(name,"next/server");return next},api);
 const prev=process.env.VERCEL_ENV;
 try{for(const env of ["preview","development"]){process.env.VERCEL_ENV=env;assert.equal(api.middleware().status,503)}
 process.env.VERCEL_ENV="production";assert.equal(api.middleware(),"NEXT");
 }finally{if(prev===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=prev}
});
test("retired Control federation and legacy project cannot be referenced by active sources",()=>{
 for(const p of ["src/lib/server.ts","src/app/api/internal/entitlements/route.ts","src/app/api/admin/installations/route.ts",".env.example",".github/workflows/ci.yml"]){
 assert.doesNotMatch(read(p),/nixinx-control-sbx-26|1080730147334|keyless-google-credential|NIXINX_CONTROL_CORPORATE_SANDBOX_PROJECT_ID|bootstrap-corporate-sandbox/);
 }
 assert.match(read("src/lib/server.ts"),/verifyIdToken\(bearer.slice\(7\),true\)/);
 assert.match(read("src/lib/server.ts"),/resolveStaffRole\(token.uid,process.env.NIXINX_ADMIN_UIDS,process.env.NIXINX_SUPERADMIN_UIDS\)/);
 assert.match(read("src/app/api/internal/entitlements/route.ts"),/return handleProductionEntitlement\(req\)/);
});
test("active files do not import deleted sandbox modules",()=>{
 for(const path of fs.readdirSync(new URL("../src",import.meta.url),{recursive:true})){
 if(!/\.(ts|tsx)$/.test(path))continue;
 const source=read("src/"+path);
 // An exact reject-only binding guard is not a dependency. Preserve it.
 const guard='if(b.projectId==="nixinx-control"||b.projectNumber==="426004498210"||b.projectId==="nixinx-control-sbx-26")throw Error("GOOGLE_CONTROL_PROJECT_FORBIDDEN");';
 if(path==="lib/client-google-binding.ts")assert.ok(source.includes(guard));
 assert.doesNotMatch(path==="lib/client-google-binding.ts"?source.replace(guard,""):source,/nixinx-control-sbx-26|1080730147334|keyless-google-credential|corporate-preview-lease|corporate-lease-contract/,"src/"+path);
 }
});
