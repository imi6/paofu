import { guardRequest } from "@/lib/honeypot";
import { localeFromRequest, translate } from "@/lib/i18n";
import { currentMember } from "@/lib/members";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { securityEvent } from "@/lib/security-events";
import { getStatement, statementCsv } from "../statement";

export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Vary": "Cookie, Accept-Language",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export async function GET(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  const locale = localeFromRequest(request);
  try {
    const member = await currentMember();
    if (!member) return new Response(translate(locale, "请先登录。", "Please sign in first."), { status: 401, headers });
    if (!hasPayoutAddress(await getSettlementProfile(member.id))) {
      return new Response(translate(locale, "请先在个人中心填写币安 UID。", "Add your Binance UID in My Account first."), { status: 403, headers });
    }
    const { searchParams } = new URL(request.url);
    const { bills } = await getStatement(member.id, {
      station: searchParams.get("station") ?? "",
      status: searchParams.get("status") ?? "",
      month: searchParams.get("month") ?? "",
    });
    const response = new Response(statementCsv(bills, locale), {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="bills.csv"',
      },
    });
    await securityEvent("member.export", member.id);
    return response;
  } catch {
    return new Response(translate(locale, "暂时无法导出账单，请稍后重试。", "Could not export bills. Please try again later."), { status: 503, headers });
  }
}
