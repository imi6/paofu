import { guardRequest } from "@/lib/honeypot";
import { currentMember } from "@/lib/members";
import { getSettlementImage } from "@/lib/settlement-profile";

export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Vary": "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Referrer-Policy": "no-referrer",
};

export async function GET(request: Request) {
  const blocked = await guardRequest(request.headers);
  if (blocked) return blocked;
  try {
    const member = await currentMember();
    if (!member) return new Response(null, { status: 401, headers });
    const params = new URL(request.url).searchParams;
    const channel = params.get("channel");
    const revision = params.get("v");
    if (!revision || revision.length > 128 || (channel !== "alipay" && channel !== "wechat")) {
      return new Response(null, { status: 404, headers });
    }
    const image = await getSettlementImage(member.id, channel, revision);
    if (!image) return new Response(null, { status: 404, headers });
    return new Response(new Uint8Array(image.bytes), { headers: { ...headers, "Content-Type": image.type } });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
