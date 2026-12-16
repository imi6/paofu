import { getMarket } from "@/lib/market";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(getMarket(), { headers: { "Cache-Control": "no-store" } });
}
