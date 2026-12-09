import { randomUUID } from "node:crypto";
import { recordPublicVisitor } from "@/lib/db";

export const runtime = "nodejs";

const visitorCookieName = "paofu_visitor_id";
const visitorIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readVisitorCookie(request: Request): string {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const cookie = cookies.find((item) => item.trim().startsWith(`${visitorCookieName}=`));
  return cookie?.trim().slice(visitorCookieName.length + 1) ?? "";
}

export async function POST(request: Request) {
  const currentVisitorId = readVisitorCookie(request);
  const visitorId = visitorIdPattern.test(currentVisitorId) ? currentVisitorId : randomUUID();
  recordPublicVisitor(visitorId);

  const forwardedProtocol = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const secure = forwardedProtocol === "https" || new URL(request.url).protocol === "https:";
  const cookieAttributes = [
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=31536000",
    ...(secure ? ["Secure"] : []),
  ].join("; ");

  const headers = new Headers({ "Cache-Control": "no-store" });
  if (visitorId !== currentVisitorId) {
    headers.set("Set-Cookie", `${visitorCookieName}=${visitorId}; ${cookieAttributes}`);
  }
  return new Response(null, {
    status: 204,
    headers,
  });
}
