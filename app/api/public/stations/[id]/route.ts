import { getPublicStation } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const station = getPublicStation(id);

  if (!station) {
    return Response.json(
      { error: "号台信息不存在或已下架。" },
      { status: 404, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  return Response.json(
    { station },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
