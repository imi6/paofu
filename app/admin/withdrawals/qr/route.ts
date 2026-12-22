import { needsAdminSetup } from "@/lib/admin-access";
import { hasAdminSession } from "@/lib/auth";
import { getWithdrawalPayoutQr } from "@/lib/withdrawal-requests";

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
  if (!await hasAdminSession() || await needsAdminSetup()) {
    return new Response(null, { status: 401, headers });
  }
  try {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    const image = await getWithdrawalPayoutQr(id);
    if (!image) return new Response(null, { status: 404, headers });
    return new Response(new Uint8Array(image.bytes), { headers: { ...headers, "Content-Type": image.type } });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
