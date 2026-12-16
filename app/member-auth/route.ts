import { clientAddress, readLimitedText } from "@/lib/request-body";
import { cancelMfa, checkMemberMfa, checkTelegram, localAccess, logoutMember, startTelegram } from "@/lib/members";
import { securityEvent } from "@/lib/security-events";
import { verifyTurnstile } from "@/lib/turnstile";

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
  const contentType = headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json" && contentType !== "application/x-www-form-urlencoded") return badRequest();
  let text: string;
  try {
    text = await readLimitedText(request, 4096);
  } catch (error) {
    return error instanceof RangeError ? json({ error: "请求内容过大。" }, 413) : badRequest();
  }
  if (contentType === "application/x-www-form-urlencoded") {
    if (new URLSearchParams(text).get("action") !== "logout") return badRequest();
    await logoutMember();
    return new Response(null, { status: 303, headers: { Location: "/me", "Cache-Control": "no-store" } });
  }
  let body;
  try { body = JSON.parse(text); } catch { return badRequest(); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest();
  const { action, name, password, ref, code, turnstileToken } = body;
  const ip = clientAddress(headers);
  if (action === "register" || action === "login" || action === "start") {
    if (!await verifyTurnstile(turnstileToken, "member_auth", ip).catch(() => false)) {
      await securityEvent("cf.reject", "member_auth");
      return json({ error: "人机验证未通过，请重试。" }, 403);
    }
    if (action === "start") {
      const result = await startTelegram(ip);
      if ("error" in result) await securityEvent("member.reject", "telegram");
      return json(result);
    }
    if (typeof name !== "string" || typeof password !== "string") return badRequest();
    const result = await localAccess(action, name, password, ip);
    if (typeof result === "string") {
      await securityEvent("member.reject", action);
      return json({ error: result }, 400);
    }
    return json(result ?? { state: "done" });
  }
  if (action === "cancelMfa") return json(await cancelMfa());
  if (action === "mfa" && typeof code === "string") {
    const result = await checkMemberMfa(code);
    if ("error" in result || "hint" in result) await securityEvent("member.reject", "mfa");
    return json(result);
  }
  if ((action === "status" || action === "cancel") && typeof ref === "string"
    && (code === undefined || (typeof code === "string" && /^\d{8}$/.test(code)))) {
    const result = await checkTelegram(ref, code ?? "", action === "cancel");
    if (action === "status" && ("error" in result || "hint" in result)) await securityEvent("member.reject", "telegram");
    return json(result);
  }
  return badRequest();
}
