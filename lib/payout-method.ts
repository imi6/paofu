export type PayoutMethod = "wallet" | "binance" | "okx";

export function isPayoutMethod(value: unknown): value is PayoutMethod {
  return value === "wallet" || value === "binance" || value === "okx";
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
