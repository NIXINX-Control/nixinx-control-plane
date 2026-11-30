import {handleProductionEntitlement} from "@/lib/corporate-production-entitlement";
import type {NextRequest} from "next/server";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(req:NextRequest){return handleProductionEntitlement(req);}
