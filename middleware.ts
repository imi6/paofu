import { NextResponse, type NextRequest } from "next/server";
import { getAdminPath } from "./lib/admin-path";

const internalAdminPath = "/admin";
const privatePages = ["/me", "/claim", "/bills", "/unsettled", "/member-auth", "/member-profile", "/api/telegram"];

function policy() {
  const dev = process.env.NODE_ENV === "development";
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  return [
    "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com${dev ? " 'unsafe-eval'" : ""}`,
    "frame-src https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
    `connect-src 'self' https://challenges.cloudflare.com${dev ? " ws: wss:" : ""}`,
  ].join("; ");
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Server Action probes often carry malformed RSC/multipart bodies or stale action IDs.
  // Browsers send a same-origin Origin plus Sec-Fetch-Site: same-origin; reject everything
  // else before React parses it or Next looks up the action.
  if (request.method === "POST" && request.headers.has("next-action")) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    if (!origin || !host || (origin !== `https://${host}` && origin !== `http://${host}`)) {
      return new NextResponse(null, { status: 403 });
    }
    if (request.headers.get("sec-fetch-site") !== "same-origin") {
      return new NextResponse(null, { status: 403 });
    }
  }
  const path = pathname.endsWith("/") && pathname !== "/" ? pathname.slice(0, -1) : pathname;
  const matches = (base: string) => path === base || path.startsWith(base + "/");
  if (matches(internalAdminPath)) return new NextResponse(null, { status: 404 });

  const adminPath = getAdminPath();
  const admin = matches(adminPath);
  const headers = new Headers(request.headers);
  headers.delete("x-internal-admin-path");
  headers.delete("x-internal-admin-route");
  const csp = policy();
  // Next reads this request header when adding the nonce to its own bootstrap scripts.
  headers.set("Content-Security-Policy", csp);
  let response: NextResponse;
  if (admin) {
    const url = request.nextUrl.clone();
    url.pathname = internalAdminPath + path.slice(adminPath.length);
    headers.set("x-internal-admin-path", adminPath);
    headers.set("x-internal-admin-route", path.slice(adminPath.length) || "/");
    response = NextResponse.rewrite(url, { request: { headers } });
  } else {
    response = NextResponse.next({ request: { headers } });
  }
  response.headers.set("Content-Security-Policy", csp);
  if (admin || privatePages.some(matches)) {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
