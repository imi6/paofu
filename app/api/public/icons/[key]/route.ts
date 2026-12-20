import { guardRequest } from "@/lib/honeypot";
import { isIconKey } from "@/lib/icon-catalog";
import { readSiteIcon } from "@/lib/site-icons";
import { unavailable } from "../../response";

export const dynamic = "force-dynamic";

function notFound() {
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  const { key } = await params;
  if (!isIconKey(key)) return notFound();
  const version = new URL(request.url).searchParams.get("v");
  try {
    const icon = await readSiteIcon(key);
    if (!icon || (version !== null && version !== icon.version)) return notFound();
    return new Response(new Uint8Array(icon.png), {
      headers: {
        "Content-Type": "image/png",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": version ? "public, max-age=31536000, immutable" : "no-cache",
      },
    });
  } catch {
    return unavailable(request);
  }
}
