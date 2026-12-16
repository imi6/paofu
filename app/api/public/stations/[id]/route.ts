import { getPublicStation } from "@/lib/db";
import { localeFromRequest, translate } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const station = getPublicStation(id);

  if (!station) {
    return Response.json(
      { error: translate(localeFromRequest(request), "号台信息不存在或已下架。", "This platform does not exist or is no longer listed.") },
      { status: 404, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  return Response.json(
    { station },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
