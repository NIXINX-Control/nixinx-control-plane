import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const s=fs.readFileSync(new URL("../src/lib/installation-verification.ts",import.meta.url),"utf8");
const js=ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {validateInstallationInput}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const input={hostname:"nelcy.corporate.nixinx.app",tenantId:"nelcy"};

test("Corporate production installation requires exact customer host, tenant ID, no caller-controlled verified flags",()=>{
 assert.deepEqual(validateInstallationInput(input),input);
 for(const extra of [
  {...input,verified:true},
  {...input,appId:"corporate"},
  {...input,environment:"production"},
  {...input,sandboxOrgId:"other"}
 ])assert.throws(()=>validateInstallationInput(extra));
 for(const hostname of ["foo.example.com","corporate.nixinx.app","nelcy-preview.corporate.nixinx.app.attacker.net","../evil","UPPER.corporate.nixinx.app"]){
  assert.throws(()=>validateInstallationInput({...input,hostname}));
 }
});
