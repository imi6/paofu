import { getPublicStations } from "@/lib/db";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { stations: getPublicStations() },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
