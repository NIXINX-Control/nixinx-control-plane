import "server-only";
import {cert,getApps,initializeApp,applicationDefault} from "firebase-admin/app";
import {getAuth} from "firebase-admin/auth";
import {getFirestore,FieldValue,Timestamp} from "firebase-admin/firestore";
import {NextRequest} from "next/server";
import {resolveStaffRole, canEditCommercialPrice, type NixinxStaffRole} from "@/lib/staff-roles";
// Vercel non-production builds have no usable cloud credential.
const isolatedBuild=process.env.VERCEL_ENV==="preview"||process.env.VERCEL_ENV==="development";
export const adminApp=getApps()[0]??initializeApp(
 isolatedBuild?{projectId:"demo-control-offline",credential:{async getAccessToken(){throw new Error("CONTROL_NON_PRODUCTION_DISABLED")}}}:
 process.env.FIREBASE_CLIENT_EMAIL&&process.env.FIREBASE_PRIVATE_KEY?{
  credential:cert({projectId:process.env.FIREBASE_PROJECT_ID,clientEmail:process.env.FIREBASE_CLIENT_EMAIL,privateKey:process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g,"\n")})
 }:{credential:applicationDefault()}
);
// Firestore accepts only ADC or certificate credentials. Do not initialize it
// in isolated builds; every attempted DB operation fails before network I/O.
export const db:ReturnType<typeof getFirestore>=isolatedBuild
 ?new Proxy({} as ReturnType<typeof getFirestore>,{get(){throw new Error("CONTROL_NON_PRODUCTION_DISABLED")}})
 :getFirestore(adminApp);
export {FieldValue,Timestamp};
export class ApiError extends Error {constructor(public status:number,message:string){super(message)}}
export async function staffIdentity(req:NextRequest):Promise<{uid:string;role:NixinxStaffRole;canEditPrice:boolean}>{
 if(isolatedBuild)throw new ApiError(503,"CONTROL_NON_PRODUCTION_DISABLED");
 const bearer=req.headers.get("authorization")||"";
 if(!bearer.startsWith("Bearer "))throw new ApiError(401,"Authentication required");
 const token=await getAuth(adminApp).verifyIdToken(bearer.slice(7),true).catch((error:unknown)=>{
  const code=typeof error==="object"&&error!==null&&"code" in error?String(error.code):"UNKNOWN";
  console.warn("nixinx_staff_auth_denied",JSON.stringify({reason:"TOKEN_VERIFICATION_FAILED",code}));
  throw new ApiError(401,"Invalid session");
 });
 // Reserved Governance Core technical identities are never staff.
 if(token.uid.startsWith("nxgov_")||token.nxGovernanceVersion!==undefined)throw new ApiError(403,"NIXINX administrator required");
 const role=resolveStaffRole(token.uid,process.env.NIXINX_ADMIN_UIDS,process.env.NIXINX_SUPERADMIN_UIDS);
 if(!role){
  console.warn("nixinx_staff_auth_denied",JSON.stringify({reason:"UID_NOT_ALLOWLISTED"}));
  throw new ApiError(403,"NIXINX administrator required");
 }
 return {uid:token.uid,role,canEditPrice:canEditCommercialPrice(role,token.email,token.email_verified)};
}
export async function adminUser(req:NextRequest){return (await staffIdentity(req)).uid}
export async function superadminUser(req:NextRequest){
 const staff=await staffIdentity(req);
 if(staff.role!=="superadmin")throw new ApiError(403,"NIXINX superadministrator required");
 return staff.uid;
}
export function ok(data:unknown,status=200){return Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}})}
export function fail(error:unknown){const e=error as Error;return Response.json({error:e instanceof ApiError?e.message:"Server error"},{status:e instanceof ApiError?e.status:500,headers:{"Cache-Control":"private, no-store"}})}
export function identifier(value:unknown){if(typeof value!=="string"||! /^[a-zA-Z0-9_-]{2,80}$/.test(value))throw new ApiError(400,"Invalid identifier");return value}
export function str(value:unknown,max=120){if(typeof value!=="string"||!value.trim()||value.length>max)throw new ApiError(400,"Invalid text");return value.trim()}
