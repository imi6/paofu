import { hasAdminSession } from "@/lib/auth";
import { guardRequest } from "@/lib/honeypot";
import { readStationIcon } from "@/lib/station-icons";
import { unavailable } from "../../response";

export const dynamic = "force-dynamic";

function notFound() {
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  const { id } = await params;
  if (!id || id.length > 128) return notFound();
  const version = new URL(request.url).searchParams.get("v");
  try {
    const icon = await readStationIcon(id);
    if (!icon || (version !== null && version !== icon.version)) return notFound();
    if (!icon.published && !(await hasAdminSession())) return notFound();
    return new Response(new Uint8Array(icon.png), {
      headers: {
        "Content-Type": "image/png",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": icon.published
          ? (version ? "public, max-age=31536000, immutable" : "no-cache")
          : "private, no-store",
      },
    });
  } catch {
    return unavailable(request);
  }
}
