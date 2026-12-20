import { NextResponse } from "next/server";
import { guardRequest } from "@/lib/honeypot";
import { defaultLocale, localeFromRequest, translate } from "@/lib/i18n";
import { communityStats } from "@/lib/partner-stats";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  try {
    return NextResponse.json(await communityStats(), { headers });
  } catch {
    const locale = request ? localeFromRequest(request) : defaultLocale;
    const error = translate(locale, "社区数据暂时不可用，请稍后重试。", "Community stats are unavailable. Please try again later.");
    return NextResponse.json({ error }, { status: 500, headers });
  }
}
