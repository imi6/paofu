import { localeFromRequest, translate } from "@/lib/i18n";
import { currentMember } from "@/lib/members";
import { getStatement, statementCsv } from "../statement";

export async function GET(request: Request) {
  const locale = localeFromRequest(request);
  const member = await currentMember();
  const headers = { "Cache-Control": "private, no-store" };
  if (!member) return new Response(translate(locale, "请先登录。", "Please sign in first."), { status: 401, headers });
  const { searchParams } = new URL(request.url);
  const { bills } = getStatement(member.id, Object.fromEntries(searchParams));
  return new Response(statementCsv(bills, locale), {
    headers: {
      ...headers,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="bills.csv"',
      "X-Content-Type-Options": "nosniff",
    },
  });
}
