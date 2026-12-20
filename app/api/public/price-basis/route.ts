import { guardRequest } from "@/lib/honeypot";
import { localeFromRequest, translate } from "@/lib/i18n";
import { getDatabase } from "@/lib/mysql";
import { getPriceBasis } from "@/lib/price-history";
import { publicJson, unavailable } from "../response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  try {
    const params = new URL(request.url).searchParams;
    const station = params.getAll("station");
    const quote = params.getAll("quote");
    const date = params.getAll("date");
    const basis = station.length === 1 && quote.length === 1 && date.length === 1
      ? await getPriceBasis(getDatabase(), station[0], quote[0], date[0])
      : null;
    if (!basis) {
      const error = translate(localeFromRequest(request), "该日期暂无公开报价。", "No public price is available for this date.");
      return publicJson({ error }, 404);
    }
    return publicJson({ basis });
  } catch {
    return unavailable(request);
  }
}
