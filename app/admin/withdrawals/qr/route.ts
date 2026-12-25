import { needsAdminSetup } from "@/lib/admin-access";
import { hasAdminSession } from "@/lib/auth";
import { getSettlementImage, getSettlementProfile } from "@/lib/settlement-profile";
import { getPayoutMethodSettings } from "@/lib/payout-method-settings";
import { getWithdrawalPayoutQr, getWithdrawalWalletQr, walletQrImage, type WalletQrChain } from "@/lib/withdrawal-requests";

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
    const search = new URL(request.url).searchParams;
    const id = search.get("id") ?? "";
    const rawChain = search.get("chain");
    const chain: WalletQrChain | null = rawChain === "bsc" || rawChain === "tron" ? rawChain : null;
    if (id) {
      const image = chain ? await getWithdrawalWalletQr(id, chain) : await getWithdrawalPayoutQr(id);
      if (!image) return new Response(null, { status: 404, headers });
      return new Response(new Uint8Array(image.bytes), { headers: { ...headers, "Content-Type": image.type } });
    }
    // Fallback for older requests without a payout snapshot: the member's current QR image or wallet address.
    const memberId = search.get("member") ?? "";
    const channel = search.get("channel");
    if (!memberId || memberId.length > 128 || /[\s\0]/.test(memberId)) {
      return new Response(null, { status: 404, headers });
    }
    if (channel === "wallet") {
      if (!chain) return new Response(null, { status: 404, headers });
      const profile = await getSettlementProfile(memberId);
      const image = await walletQrImage(chain, chain === "tron" ? profile.tronAddress : profile.bscAddress);
      if (!image) return new Response(null, { status: 404, headers });
      return new Response(new Uint8Array(image.bytes), { headers: { ...headers, "Content-Type": image.type } });
    }
    if (channel !== "alipay" && channel !== "wechat") {
      return new Response(null, { status: 404, headers });
    }
    const payoutMethods = await getPayoutMethodSettings();
    if (channel === "alipay" ? !payoutMethods.alipayEnabled : !payoutMethods.wechatEnabled) {
      return new Response(null, { status: 404, headers });
    }
    const profile = await getSettlementProfile(memberId);
    const image = profile.revision ? await getSettlementImage(memberId, channel, profile.revision) : null;
    if (!image) return new Response(null, { status: 404, headers });
    return new Response(new Uint8Array(image.bytes), { headers: { ...headers, "Content-Type": image.type } });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
