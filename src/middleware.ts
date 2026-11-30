import {NextResponse} from "next/server";
export function middleware(){
 if(process.env.VERCEL_ENV==="preview"||process.env.VERCEL_ENV==="development")
  return new NextResponse("NIXINX Control is available only in production.",{status:503,headers:{"Cache-Control":"no-store"}});
 return NextResponse.next();
}
export const config={matcher:"/:path*"};
