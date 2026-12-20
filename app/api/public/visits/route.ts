import { randomUUID } from "node:crypto";
import { recordPublicVisitor } from "@/lib/db";
import { guardRequest } from "@/lib/honeypot";
import { readLimitedText } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const visitorCookieName = "paofu_visitor_id";
const visitorIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readVisitorCookie(request: Request): string {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const cookie = cookies.find((item) => item.trim().startsWith(`${visitorCookieName}=`));
  return cookie?.trim().slice(visitorCookieName.length + 1) ?? "";
}

export async function POST(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  const headers = new Headers({ "Cache-Control": "private, no-store, max-age=0" });
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403, headers });
  }
  try {
    // VisitLogger sends no payload; never accept visitor IDs from the body.
    await readLimitedText(request, 0);
  } catch (error) {
    return new Response(null, { status: error instanceof RangeError ? 413 : 400, headers });
  }

  const currentVisitorId = readVisitorCookie(request);
  const visitorId = visitorIdPattern.test(currentVisitorId) ? currentVisitorId : randomUUID();
  try {
    await recordPublicVisitor(visitorId);
  } catch {
    return new Response(null, { status: 503, headers });
  }

  const secure = process.env.NODE_ENV === "production" || new URL(request.url).protocol === "https:" ||
    (process.env.TRUST_PROXY === "true" && request.headers.get("x-forwarded-proto") === "https");
  const cookieAttributes = [
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=31536000",
    ...(secure ? ["Secure"] : []),
  ].join("; ");

  if (visitorId !== currentVisitorId) {
    headers.set("Set-Cookie", `${visitorCookieName}=${visitorId}; ${cookieAttributes}`);
  }
  return new Response(null, {
    status: 204,
    headers,
  });
}
