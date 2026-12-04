import type {NextRequest} from "next/server";
import {handleRuntimeInstallation} from "@/lib/runtime-installation-service";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export function POST(request:NextRequest){return handleRuntimeInstallation(request,"apply");}
