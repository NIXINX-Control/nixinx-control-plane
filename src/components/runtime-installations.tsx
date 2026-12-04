"use client";

import {useEffect, useRef, useState} from "react";
import type {User} from "firebase/auth";
import SearchableRecordSelector from "./searchable-record-selector";

type CatalogEntry = {id:string; name?:string; status?:string};
type Scope = {installationId:string; tenantId:string; appId:string; environment:"production"; hostname:string};
type Plan = {
  mode:"RUNTIME_INSTALLATION_PLAN";
  scope:Scope;
  product:{name:string; appId:string; repository:string; vercelProjectId:string; projectName:string};
  release:{sourceCommit:string; deploymentId:string; hostname:string};
  modules:{id:string; name:string; status:string; verified:boolean}[];
  status:"READY_TO_REGISTER"|"ALREADY_REGISTERED"|"BLOCKED";
  canApply:boolean;
  confirmationDigest:string;
  problems:string[];
  canVerifyRelease:boolean;
  verifyReleaseDigest:string;
  releaseVerificationProblems:string[];
};
type Installation = Scope & {runtimeProtocol:string; status:string; verified:boolean; dataAuthorizationVerified:boolean};
type Action = "plan"|"apply"|"verify-release";

const labels:Record<string,string> = {
  RUNTIME_CONTRACT_NOT_DECLARED:"Esta aplicación todavía no declara el contrato de instalaciones compartidas.",
  TENANT_NOT_ACTIVE:"El cliente debe estar activo antes de preparar una instalación.",
  APP_NOT_ACTIVE:"La aplicación debe estar activa en el catálogo.",
  WORKLOAD_DISABLED:"La identidad del producto está deshabilitada. Requiere una revisión independiente del alta.",
  PRODUCT_REGISTRATION_REQUIRED:"Primero registra y activa la aplicación en el catálogo.",
  PRODUCT_BINDING_CHANGED:"La vinculación del producto cambió. Revisa su repositorio y proyecto antes de continuar.",
  PRODUCT_PROJECT_CONFLICT:"El proyecto está vinculado a otro producto o falta su registro único.",
  PRODUCTION_RELEASE_UNVERIFIED:"No se pudo comprobar la versión publicada para este dominio.",
  INDIVIDUAL_RUNTIME_REQUIREMENTS_UNVERIFIED:"La aplicación no declara los requisitos de conexión individual necesarios.",
  MODULE_CATALOG_MISMATCH:"Los módulos del catálogo no coinciden con el manifiesto publicado.",
  HOSTNAME_BINDING_CONFLICT:"Este dominio ya tiene una vinculación diferente.",
  INSTALLATION_ID_CONFLICT:"Este identificador ya está asignado a otra instalación.",
  INCOMPLETE_REGISTRATION_REQUIRES_RECONCILIATION:"El registro está incompleto. Debe reconciliarse antes de continuar.",
  INSTALLATION_DISABLED:"La instalación está deshabilitada. Este registro no la reactiva.",
  INSTALLATION_STATE_UNVERIFIED:"El estado de la instalación requiere revisión.",
  INSTALLATION_RELEASE_CHANGED:"La versión publicada cambió desde el registro. Debe reconciliarse antes de continuar.",
  WORKLOAD_BINDING_CONFLICT:"La identidad del producto no coincide con el proyecto registrado.",
  INACTIVE_REGISTRATION_REQUIRED:"Primero registra la instalación en preparación.",
  INSTALLATION_NOT_INACTIVE:"La comprobación inicial requiere una instalación en preparación, con el acceso pendiente.",
  REGISTERED_RELEASE_CHANGED:"La versión registrada ya no coincide con la publicación actual.",
  MODULE_MANIFEST_EMPTY:"El manifiesto debe declarar al menos un módulo.",
  MODULE_VERIFIED_RELEASE_CHANGED:"Los módulos fueron verificados con otra versión. Deben reconciliarse antes de continuar.",
  MODULE_VERIFICATION_REQUIRES_RECONCILIATION:"Hay comprobaciones anteriores de módulos que requieren reconciliación.",
  MODULE_STATE_CHANGED:"El estado de un módulo cambió. Revisa el catálogo antes de continuar.",
};
function problemLabel(code:string){return labels[code] ?? "Requiere revisión: " + code;}
function scopeMatches(a:Scope,b:Scope){
  return a.installationId===b.installationId&&a.tenantId===b.tenantId&&a.appId===b.appId&&a.environment===b.environment&&a.hostname===b.hostname;
}

export default function RuntimeInstallations({user,tenants,apps,onRefresh}:{
  user:User; tenants:CatalogEntry[]; apps:CatalogEntry[]; onRefresh:()=>Promise<void>;
}){
  const [tenantId,setTenantId]=useState("");
  const [appId,setAppId]=useState("");
  const [installationId,setInstallationId]=useState("");
  const [hostname,setHostname]=useState("");
  const [plan,setPlan]=useState<Plan|null>(null);
  const [items,setItems]=useState<Installation[]>([]);
  const [busy,setBusy]=useState<Action|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const active=useRef(true);
  const inFlight=useRef(false);
  const abort=useRef<AbortController|null>(null);

  async function request(path:string,body?:unknown,signal?:AbortSignal){
    const token=await user.getIdToken();
    if(signal?.aborted)throw new Error("Solicitud cancelada.");
    const response=await fetch(path,{
      method:body===undefined?"GET":"POST", cache:"no-store", credentials:"same-origin",
      headers:{authorization:"Bearer "+token,...(body===undefined?{}:{"content-type":"application/json"})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000),
    });
    const result=await response.json();
    if(!response.ok)throw new Error(typeof result.error==="string"?result.error:"No se pudo completar la operación.");
    return result;
  }

  async function refresh(signal?:AbortSignal){
    const result=await request("/api/admin/installations",undefined,signal);
    if(active.current&&!signal?.aborted){
      setItems(Array.isArray(result.installations)?result.installations.filter((i:Installation)=>i.runtimeProtocol==="nixinx-runtime-v1"):[]);
    }
  }

  useEffect(()=>{
    active.current=true;
    const controller=new AbortController();
    void refresh(controller.signal).catch(()=>{
      if(active.current&&!controller.signal.aborted)setError("No se pudieron consultar las instalaciones. Puedes volver a revisar el registro.");
    });
    return()=>{active.current=false;controller.abort();abort.current?.abort();};
  },[user]);

  function change(set:(value:string)=>void,value:string){
    if(inFlight.current)return;
    set(value);setPlan(null);setError("");setNotice("");
  }
  function select(item:Installation){
    if(inFlight.current)return;
    setTenantId(item.tenantId);setAppId(item.appId);setInstallationId(item.installationId);setHostname(item.hostname);
    setPlan(null);setError("");setNotice("");
  }
  async function review(scope:Scope,signal:AbortSignal){
    const result=await request("/api/admin/runtime-installations/plan",{scope},signal) as Plan;
    if(result.mode!=="RUNTIME_INSTALLATION_PLAN"||!result.scope||!scopeMatches(result.scope,scope)||!Array.isArray(result.problems)){
      throw new Error("La respuesta no corresponde a esta instalación. Vuelve a revisar el registro.");
    }
    if(active.current&&!signal.aborted)setPlan(result);
    return result;
  }
  async function run(action:Action){
    if(inFlight.current)return;
    const scope:Scope={installationId:installationId.trim(),tenantId,appId,environment:"production",hostname:hostname.trim().toLowerCase()};
    if(!scope.installationId||!scope.tenantId||!scope.appId||!scope.hostname){setError("Completa los cuatro datos de la instalación.");return;}
    if(action!=="plan"&&(!plan||!scopeMatches(plan.scope,scope))){setPlan(null);setError("Revisa la instalación antes de registrar un cambio.");return;}
    const controller=new AbortController();abort.current=controller;
    inFlight.current=true;setBusy(action);setError("");setNotice("");
    try{
      if(action==="plan")await review(scope,controller.signal);
      else{
        const digest=action==="apply"?plan!.confirmationDigest:plan!.verifyReleaseDigest;
        const result=await request("/api/admin/runtime-installations/"+action,{scope,confirmationDigest:digest},controller.signal);
        if(!active.current||controller.signal.aborted)return;
        setPlan(null);
        setNotice(action==="apply"
          ?(result.status==="ALREADY_REGISTERED"?"La instalación ya estaba registrada. Esta acción no cambia su acceso.":"Instalación registrada en preparación. El acceso a la aplicación sigue cerrado.")
          :"Versión y módulos comprobados. La conexión a los datos y la habilitación de la instalación siguen pendientes.");
        await onRefresh();
        await refresh(controller.signal);
        await review(scope,controller.signal);
      }
    }catch(e){
      if(active.current&&!controller.signal.aborted){setError(e instanceof Error?e.message:"No se pudo completar la operación.");setPlan(null);}
    }finally{
      inFlight.current=false;
      if(active.current)setBusy(null);
      if(abort.current===controller)abort.current=null;
    }
  }

  return <section className="panel" aria-labelledby="runtime-installations-title">
    <h2 id="runtime-installations-title" className="subheading">Instalaciones compartidas</h2>
    <p className="caption">Vincula un cliente y su dominio a una aplicación registrada. La preparación, la conexión a los datos y la licencia se comprueban por separado.</p>
    <form onSubmit={event=>{event.preventDefault();void run("plan");}}>
      <div className="fields" style={{maxWidth:760}}>
        <SearchableRecordSelector required label="Cliente" value={tenantId} disabled={busy!==null}
          options={tenants.filter(t=>t.status==="active").map(t=>({id:t.id,name:t.name||t.id}))} onChange={v=>change(setTenantId,v)}/>
        <SearchableRecordSelector required label="Aplicación" value={appId} disabled={busy!==null}
          options={apps.filter(a=>a.status==="active").map(a=>({id:a.id,name:a.name||a.id}))} onChange={v=>change(setAppId,v)}/>
        <label className="field">Identificador de instalación
          <input required maxLength={80} value={installationId} disabled={busy!==null} onChange={e=>change(setInstallationId,e.target.value)} autoComplete="off"/>
          <span className="caption">El identificador asignado a esta instalación en el producto.</span>
        </label>
        <label className="field">Dominio de la instalación
          <input required maxLength={253} value={hostname} disabled={busy!==null} onChange={e=>change(setHostname,e.target.value)} autoComplete="off" spellCheck={false} placeholder={appId?"cliente."+appId+".nixinx.app":"cliente.aplicacion.nixinx.app"}/>
        </label>
      </div>
      <div className="row" style={{marginTop:16}}><button className="btn" type="submit" disabled={busy!==null}>{busy==="plan"?"Revisando…":"Revisar instalación"}</button></div>
    </form>
    {error&&<p className="error" role="alert">{error}</p>}
    {notice&&<p role="status" className="notice">{notice}</p>}
    {plan&&<div style={{marginTop:20}}>
      <h3 className="subheading">{plan.product.name} · {plan.scope.hostname}</h3>
      <p>{plan.status==="ALREADY_REGISTERED"?"La instalación ya está registrada. Su autorización de acceso se administra por separado.":plan.status==="BLOCKED"?"Hay comprobaciones pendientes antes del registro.":"La instalación puede registrarse en preparación."}</p>
      {plan.problems.map((p,i)=><p key={p+i} className="error">{problemLabel(p)}</p>)}
      <div className="row" style={{gap:12,flexWrap:"wrap"}}>
        <button className="btn" type="button" disabled={busy!==null||!plan.canApply||plan.status==="ALREADY_REGISTERED"} onClick={()=>void run("apply")}>{busy==="apply"?"Registrando…":"Registrar en preparación"}</button>
        <button className="btn secondary" type="button" disabled={busy!==null||!plan.canVerifyRelease} onClick={()=>void run("verify-release")}>{busy==="verify-release"?"Comprobando…":"Verificar versión y módulos"}</button>
      </div>
      {plan.status==="ALREADY_REGISTERED"&&(plan.releaseVerificationProblems||[]).map((p,i)=><p className="caption" key={p+i}>{problemLabel(p)}</p>)}
      <p className="caption">Un registro nuevo queda en preparación. Verificar una versión no concede acceso a los datos ni activa la instalación.</p>
      <details><summary className="caption">Ver versión comprobada</summary><p className="caption">Repositorio: {plan.product.repository}<br/>Versión: {plan.release.sourceCommit}<br/>Publicación: {plan.release.deploymentId}</p></details>
    </div>}
    {items.length>0&&<div style={{marginTop:24}}><h3 className="subheading">Registros compartidos</h3>
      {items.map(item=><div className="item" key={item.hostname}><div><b>{item.hostname}</b><p className="caption">{item.tenantId} · {item.appId} · {item.status==="draft"?"En preparación":item.status}</p></div>
        <button className="btn outline tiny" type="button" disabled={busy!==null} onClick={()=>select(item)}>Revisar</button></div>)}
    </div>}
  </section>;
}
