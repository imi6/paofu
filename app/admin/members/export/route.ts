import { needsAdminSetup } from "@/lib/admin-access";
import { hasAdminSession } from "@/lib/auth";
import { localeFromRequest, translate } from "@/lib/i18n";
import { securityEvent } from "@/lib/security-events";
import { memberFilters, memberList, membersCsv } from "../member-list";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    "Vary": "Cookie",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  const locale = localeFromRequest(request);
  if (!await hasAdminSession() || await needsAdminSetup()) {
    return new Response(translate(locale, "请先登录管理台。", "Please sign in to the admin console first."), { status: 401, headers });
  }
  const params = new URL(request.url).searchParams;
  const filters = memberFilters(params.get("q") ?? "", params.get("binding") ?? "", params.get("profile") ?? "");
  const { rows } = await memberList(filters);
  const response = new Response(membersCsv(rows, locale), {
    headers: {
      ...headers,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="members.csv"',
    },
  });
  await securityEvent("admin.export", "admin");
  return response;
}
