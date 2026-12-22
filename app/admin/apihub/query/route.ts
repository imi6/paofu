import { NextResponse, type NextRequest } from "next/server";
import { adminAccessRedirect } from "@/lib/admin-access";
import {
  clearApiHubCredentials,
  getApiHubCredentialsSummary,
  getSavedApiHubCredentials,
  saveApiHubCredentials,
} from "@/lib/admin-apihub-credentials";
import { ApiHubKnifeError, readApiHubDownstream } from "@/lib/apihub-knife";
import { apiHubGuardCookieJar } from "@/lib/apihub-guard-cookie";
import { persistApiHubDownstream } from "@/lib/apihub-sync-worker";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const errors: Record<ApiHubKnifeError["code"], string> = {
  invalidUsername: "请填写有效的 APIHub 账号。",
  invalidPassword: "请填写有效的 APIHub 密码。",
  auth: "APIHub 账号或密码不正确。",
  notSupplier: "APIHub 登录成功，但当前账号没有读取供应商账单的权限。请确认使用的是供货账号。",
  unavailable: "暂时无法从 APIHub 获取数据，请稍后重试。",
  verification: "APIHub 当前要求完成人机验证，请先在供应商查询页配置有效的验证 Cookie 后重试。",
  invalidResponse: "APIHub 返回的数据不完整，暂时无法确认未结算刀数。",
};

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > 8192)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 8192) return null;
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  let parsed: unknown;
  try {
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return null; }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown> : null;
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  let originUrl: URL | null = null;
  try { originUrl = origin ? new URL(origin) : null; } catch { /* Rejected below. */ }
  if (!originUrl || !host || originUrl.host.toLowerCase() !== host.toLowerCase() ||
      (process.env.NODE_ENV === "production" && originUrl.protocol !== "https:")) {
    return reply({ ok: false, message: "请求来源无效，请刷新页面后重试。" }, 403);
  }

  const target = await adminAccessRedirect();
  if (target) return reply({ ok: false, message: "后台登录状态已过期，请重新登录。", redirectTo: target }, 401);

  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") return reply({ ok: false, message: "请求格式无效，请刷新页面后重试。" }, 415);
  const input = await readBody(request);
  if (!input || typeof input.action !== "string") return reply({ ok: false, message: "表单内容无效，请刷新页面后重试。" }, 400);

  if (input.action === "save") {
    try {
      const saved = await saveApiHubCredentials(input.username, input.password);
      return reply({ ok: true, saved });
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("请填写")
        ? error.message : "APIHub 账号密码保存失败，请稍后重试。";
      return reply({ ok: false, message }, 400);
    }
  }
  if (input.action === "clear") {
    await clearApiHubCredentials();
    return reply({ ok: true, saved: { configured: false, usernameMasked: "" } });
  }
  if (input.action !== "query") return reply({ ok: false, message: "请求操作无效。" }, 400);

  try {
    const credentials = input.useSaved === true
      ? await getSavedApiHubCredentials()
      : { username: input.username, password: input.password };
    if (!credentials) return reply({ ok: false, message: "还没有保存 APIHub 账号密码，请先填写并保存。" }, 400);
    const result = await readApiHubDownstream(credentials.username, credentials.password, undefined, undefined, apiHubGuardCookieJar);
    let warning: string | undefined;
    try {
      await persistApiHubDownstream(result);
    } catch {
      // Never log database details: they may belong to encrypted supplier records.
      console.warn("APIHub query save failed");
      warning = "APIHub 数据已拉取，但保存到数据库失败，请稍后重试。";
    }
    return reply({ ok: true, result: result.summary, suppliers: result.perSupplier, warning });
  } catch (error) {
    const message = error instanceof ApiHubKnifeError ? errors[error.code] : "APIHub 查询失败，请稍后重试。";
    return reply({ ok: false, message }, 200);
  }
}

export async function GET() {
  return reply({ ok: false, message: "Method not allowed." }, 405);
}
