import { getSiteSettings } from "@/lib/db";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { settings: getSiteSettings() },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
