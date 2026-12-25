export type PayoutMethod = "wallet" | "binance" | "okx";
export type PayoutDestinationMethod = PayoutMethod | "alipay" | "wechat";

export type PayoutDestination =
  | { method: "binance"; binanceUid: string; binanceUsername: string }
  | { method: "okx"; okxId: string; okxUsername: string }
  | { method: "wallet"; bscAddress: string; tronAddress: string }
  | { method: "alipay" }
  | { method: "wechat" };

export type PayoutProfile = {
  payoutMethod: PayoutMethod | "";
  binanceUid: string;
  binanceUsername: string;
  bscAddress: string;
  tronAddress: string;
  okxId: string;
  okxUsername: string;
  alipay?: boolean;
  wechat?: boolean;
};

export function isPayoutMethod(value: unknown): value is PayoutMethod {
  return value === "wallet" || value === "binance" || value === "okx";
}

export function isPayoutDestinationMethod(value: unknown): value is PayoutDestinationMethod {
  return isPayoutMethod(value) || value === "alipay" || value === "wechat";
}

// Keep exchange IDs as strings: a 20-digit ID can exceed Number.MAX_SAFE_INTEGER.
const exchangeId = /^[1-9][0-9]{0,19}$/;
export const payoutPatterns = {
  bscAddress: /^0x(?!0{40}$)[0-9a-fA-F]{40}$/,
  tronAddress: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
  binanceUid: exchangeId,
  binanceUsername: /^[^\s\p{Cc}\p{Cf}]{1,64}$/u,
  okxId: exchangeId,
  okxUsername: /^[^\s\p{Cc}\p{Cf}]{1,64}$/u,
};

function validOptionalUsername(value: string) {
  return value === "" || payoutPatterns.okxUsername.test(value);
}

/** Validates a payout destination snapshot stored with a withdrawal request. */
export function isPayoutDestination(value: unknown): value is PayoutDestination {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  switch (item.method) {
    case "binance":
      return typeof item.binanceUid === "string" && payoutPatterns.binanceUid.test(item.binanceUid) &&
        typeof item.binanceUsername === "string" && payoutPatterns.binanceUsername.test(item.binanceUsername);
    case "okx":
      return typeof item.okxId === "string" && payoutPatterns.okxId.test(item.okxId) &&
        typeof item.okxUsername === "string" && validOptionalUsername(item.okxUsername);
    case "wallet": {
      if (typeof item.bscAddress !== "string" || typeof item.tronAddress !== "string") return false;
      const { bscAddress, tronAddress } = item;
      if (!bscAddress && !tronAddress) return false;
      return (!bscAddress || payoutPatterns.bscAddress.test(bscAddress)) &&
        (!tronAddress || payoutPatterns.tronAddress.test(tronAddress));
    }
    case "alipay":
    case "wechat":
      return true;
    default:
      return false;
  }
}

export type PayoutQrAvailability = {
  alipayEnabled: boolean;
  wechatEnabled: boolean;
};

/** Lists the payout methods the member has actually bound in Payout settings. */
export function boundPayoutDestinations(profile: PayoutProfile, availability?: PayoutQrAvailability): PayoutDestination[] {
  const destinations: PayoutDestination[] = [];
  if (profile.payoutMethod === "binance" &&
      isPayoutDestination({ method: "binance", binanceUid: profile.binanceUid, binanceUsername: profile.binanceUsername })) {
    destinations.push({ method: "binance", binanceUid: profile.binanceUid, binanceUsername: profile.binanceUsername });
  } else if (profile.payoutMethod === "okx" &&
      isPayoutDestination({ method: "okx", okxId: profile.okxId, okxUsername: profile.okxUsername })) {
    destinations.push({ method: "okx", okxId: profile.okxId, okxUsername: profile.okxUsername });
  } else if (profile.payoutMethod === "wallet" &&
      isPayoutDestination({ method: "wallet", bscAddress: profile.bscAddress, tronAddress: profile.tronAddress })) {
    destinations.push({ method: "wallet", bscAddress: profile.bscAddress, tronAddress: profile.tronAddress });
  }
  if (profile.alipay && (availability?.alipayEnabled ?? true)) destinations.push({ method: "alipay" });
  if (profile.wechat && (availability?.wechatEnabled ?? true)) destinations.push({ method: "wechat" });
  return destinations;
}

function maskValue(value: string) {
  if (value.length > 10) return `${value.slice(0, 4)}…${value.slice(-4)}`;
  if (value.length > 4) return `${value.slice(0, 2)}…${value.slice(-2)}`;
  return "••••";
}

/** Human-readable destination; admins see full details, members see a masked summary. */
export function payoutDestinationText(destination: PayoutDestination, english: boolean, mask = false) {
  const show = (value: string) => mask ? maskValue(value) : value;
  switch (destination.method) {
    case "binance": {
      const username = destination.binanceUsername ? `${english ? " · Username " : " · 用户名 "}${show(destination.binanceUsername)}` : "";
      return `${english ? "Binance" : "币安"} · UID ${show(destination.binanceUid)}${username}`;
    }
    case "okx": {
      const username = destination.okxUsername ? `${english ? " · Username " : " · 用户名 "}${show(destination.okxUsername)}` : "";
      return `${english ? "OKX" : "欧易"} · ID ${show(destination.okxId)}${username}`;
    }
    case "wallet": {
      const parts = [
        destination.bscAddress && `BSC ${show(destination.bscAddress)}`,
        destination.tronAddress && `Tron ${show(destination.tronAddress)}`,
      ].filter(Boolean).join(" / ");
      return `${english ? "Cold wallet" : "冷钱包"} · ${parts}`;
    }
    case "alipay":
      return english ? "Alipay QR code" : "支付宝收款码";
    case "wechat":
      return english ? "WeChat Pay QR code" : "微信收款码";
  }
}
