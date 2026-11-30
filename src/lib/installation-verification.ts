const hostnamePattern=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.corporate\.nixinx\.app$/;
const identifierPattern=/^[A-Za-z0-9_-]{2,80}$/;

export function validateInstallationInput(value:unknown):{hostname:string;tenantId:string}{
 if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Invalid installation request");
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(k=>!["hostname","tenantId"].includes(k))||
  typeof v.hostname!=="string"||!hostnamePattern.test(v.hostname)||
  typeof v.tenantId!=="string"||!identifierPattern.test(v.tenantId))
  throw new Error("Invalid installation request");
 return {hostname:v.hostname,tenantId:v.tenantId};
}
