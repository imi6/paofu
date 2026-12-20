import { publicMarket } from "@/app/public-data";
import { guardRequest } from "@/lib/honeypot";
import { getMarket } from "@/lib/market";
import { listUpcomingSchedules } from "@/lib/quote-schedule";
import { publicJson, unavailable } from "../response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  try {
    const [market, upcoming] = await Promise.all([getMarket(), listUpcomingSchedules()]);
    const publicIds = new Set(market.stations.map(station => station.id));
    const schedules = upcoming.filter(item => publicIds.has(item.stationId))
      .map(({ stationId, stationName, label, unitText, amount, effectiveDate, note }) =>
        ({ stationId, stationName, label, unitText, amount, effectiveDate, note }));
    return publicJson({ ...publicMarket(market), schedules });
  } catch {
    return unavailable(request);
  }
}
