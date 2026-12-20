import { publicStation } from "@/app/public-data";
import { getPublicStation } from "@/lib/db";
import { guardRequest } from "@/lib/honeypot";
import { localeFromRequest, translate } from "@/lib/i18n";
import { publicJson, unavailable } from "../../response";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  try {
    const { id } = await params;
    const station = id && id.length <= 128 ? await getPublicStation(id) : null;
    if (!station) {
      const error = translate(localeFromRequest(request), "号台信息不存在或已下架。", "This platform does not exist or is no longer listed.");
      return publicJson({ error }, 404);
    }
    return publicJson({ station: publicStation(station) });
  } catch {
    return unavailable(request);
  }
}
