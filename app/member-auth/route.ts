import { isIP } from "node:net";
import { checkTelegram, localAccess, logoutMember, startTelegram } from "@/lib/members";

export const runtime = "nodejs";

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const { headers } = request;
  const host = headers.get("host") ?? new URL(request.url).host;
  const origin = headers.get("origin");
  const site = headers.get("sec-fetch-site");
  if ((site && site !== "same-origin") || (origin !== `https://${host}` && origin !== `http://${host}`)) {
    return json({ error: "请从本站页面提交。" }, 403);
  }
  const badRequest = () => json({ error: "请求无效，请刷新页面重试。" }, 400);
  if (Number(headers.get("content-length")) > 4096) return badRequest();
  const contentType = headers.get("content-type")?.split(";")[0];
  if (contentType === "application/x-www-form-urlencoded") {
    if (new URLSearchParams(await request.text()).get("action") !== "logout") return badRequest();
    await logoutMember();
    return new Response(null, { status: 303, headers: { Location: "/me", "Cache-Control": "no-store" } });
  }
  if (contentType !== "application/json") return badRequest();
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return badRequest();
  const { action, name, password, ref, code } = body;
  // The edge proxy should overwrite the forwarding header with the actual client address.
  const address = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "";
  const ip = isIP(address) ? address : "unknown";
  if (action === "register" || action === "login") {
    if (typeof name !== "string" || typeof password !== "string") return badRequest();
    const error = await localAccess(action, name, password, ip);
    return error ? json({ error }, 400) : json({ state: "done" });
  }
  if (action === "start") return json(await startTelegram(ip));
  if ((action === "status" || action === "cancel") && typeof ref === "string"
    && (code === undefined || (typeof code === "string" && /^\d{8}$/.test(code)))) {
    return json(await checkTelegram(ref, code ?? "", action === "cancel"));
  }
  return badRequest();
}
