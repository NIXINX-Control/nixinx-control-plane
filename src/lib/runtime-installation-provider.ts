import "server-only";
import {discoverProduct,DiscoveryUnavailable} from "./product-discovery-provider";
import {getProviderToken,providerTeam} from "./provider-connections";
import {trustedRuntimeProductInput,runtimeObject,type RuntimeRecord,type RuntimeProductObservation} from "./runtime-installation-plan";
import type {RuntimeScope} from "./runtime-access";

async function vercelRead(path:string,token:string,team:string):Promise<RuntimeRecord>{
 const url="https://api.vercel.com"+path+"?teamId="+encodeURIComponent(team);
 try{
  const response=await fetch(url,{method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(7000)});
  if(!response.ok)throw new DiscoveryUnavailable("RUNTIME_PROVIDER_READ_UNAVAILABLE");
  const data:unknown=await response.json();
  if(!runtimeObject(data))throw new DiscoveryUnavailable("RUNTIME_PROVIDER_RESPONSE_INVALID");
  return data;
 }catch{throw new DiscoveryUnavailable("RUNTIME_PROVIDER_READ_UNAVAILABLE");}
}
export async function observeRuntimeProduct(scope:RuntimeScope,app:RuntimeRecord|undefined):Promise<RuntimeProductObservation>{
 const input=trustedRuntimeProductInput(scope.appId,app);
 const discovery=await discoverProduct(input);
 if(!discovery.release||discovery.release.sourceCommit!==discovery.sourceCommit)throw Error("PRODUCTION_RELEASE_UNVERIFIED");
 let team:string,token:string;
 try{team=providerTeam();token=await getProviderToken("vercel");}catch{throw new DiscoveryUnavailable("RUNTIME_PROVIDER_CREDENTIALS_UNAVAILABLE");}
 const [project,alias,deployment]=await Promise.all([
  vercelRead("/v9/projects/"+input.vercelProjectId,token,team),
  vercelRead("/v4/aliases/"+encodeURIComponent(scope.hostname),token,team),
  vercelRead("/v13/deployments/"+discovery.release.deploymentId,token,team),
 ]);
 const target=runtimeObject(project.targets)&&runtimeObject(project.targets.production)?project.targets.production:undefined;
 const git=runtimeObject(deployment.gitSource)?deployment.gitSource:undefined;
 const meta=runtimeObject(deployment.meta)?deployment.meta:undefined;
 const aliasDeployment=runtimeObject(alias.deployment)?alias.deployment:undefined;
 const linked=runtimeObject(project.link)?project.link:undefined;
 if(project.id!==input.vercelProjectId||project.accountId!==team||typeof project.name!=="string"||!/^[a-z0-9][a-z0-9-]{0,99}$/.test(project.name)||
  linked?.type!=="github"||linked.org+"/"+linked.repo!==input.repository||linked.productionBranch!=="main"||
  target?.id!==discovery.release.deploymentId||alias.alias!==scope.hostname||alias.projectId!==input.vercelProjectId||
  alias.deploymentId!==discovery.release.deploymentId||(alias.deployment!==undefined&&alias.deployment!==null&&(!aliasDeployment||aliasDeployment.id!==discovery.release.deploymentId))||
  (alias.redirect!==undefined&&alias.redirect!==null)||(alias.deletedAt!==undefined&&alias.deletedAt!==null)||
  (alias.microfrontends!==undefined&&alias.microfrontends!==null)||
  deployment.id!==discovery.release.deploymentId||deployment.projectId!==input.vercelProjectId||deployment.target!=="production"||deployment.readyState!=="READY"||
  (git?.sha??meta?.githubCommitSha)!==discovery.sourceCommit)throw Error("HOSTNAME_RELEASE_BINDING_UNVERIFIED");
 return {product:{appId:scope.appId,name:discovery.manifest.applicationName as string,repository:input.repository,vercelProjectId:input.vercelProjectId,projectName:project.name},
  release:{sourceCommit:discovery.sourceCommit,deploymentId:discovery.release.deploymentId,hostname:scope.hostname},manifest:discovery.manifest};
}
