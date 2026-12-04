import { NextResponse, type NextRequest } from "next/server";
import { getAdminPath } from "./lib/admin-path";

const internalAdminPath = "/admin";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const normalizedPathname = pathname.endsWith("/") && pathname !== "/"
    ? pathname.slice(0, -1)
    : pathname;
  const adminPath = getAdminPath();

  if (normalizedPathname === internalAdminPath || normalizedPathname.startsWith(internalAdminPath + "/")) {
    return new NextResponse(null, { status: 404 });
  }

  if (normalizedPathname === adminPath || normalizedPathname.startsWith(adminPath + "/")) {
    const rewrittenUrl = request.nextUrl.clone();
    rewrittenUrl.pathname = internalAdminPath + normalizedPathname.slice(adminPath.length);
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-internal-admin-path", adminPath);
    return NextResponse.rewrite(rewrittenUrl, {
      request: { headers: requestHeaders },
    });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
