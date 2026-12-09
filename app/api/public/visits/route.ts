import { recordPublicPageVisit } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const payload: unknown = await request.json().catch(() => null);
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("pathname" in payload) ||
    typeof payload.pathname !== "string"
  ) {
    return new Response(null, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const recorded = recordPublicPageVisit(payload.pathname);
  return new Response(null, {
    status: recorded ? 204 : 400,
    headers: { "Cache-Control": "no-store" },
  });
}
