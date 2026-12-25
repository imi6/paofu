import "server-only";

import { getDatabase } from "./mysql";

export type PayoutMethodSettings = {
  alipayEnabled: boolean;
  wechatEnabled: boolean;
};

export const defaultPayoutMethodSettings: PayoutMethodSettings = {
  alipayEnabled: true,
  wechatEnabled: true,
};

export async function getPayoutMethodSettings(): Promise<PayoutMethodSettings> {
  const row = await getDatabase().prepare(
    "SELECT alipay_enabled, wechat_enabled FROM payout_method_settings WHERE id=1",
  ).get<{ alipay_enabled: number; wechat_enabled: number }>();
  if (!row) return { ...defaultPayoutMethodSettings };
  return { alipayEnabled: Boolean(row.alipay_enabled), wechatEnabled: Boolean(row.wechat_enabled) };
}

export async function savePayoutMethodSettings(input: PayoutMethodSettings): Promise<PayoutMethodSettings> {
  const next = { alipayEnabled: Boolean(input.alipayEnabled), wechatEnabled: Boolean(input.wechatEnabled) };
  await getDatabase().prepare(`INSERT INTO payout_method_settings
    (id, alipay_enabled, wechat_enabled, updated_at) VALUES (1, ?, ?, ?)
    ON DUPLICATE KEY UPDATE alipay_enabled=VALUES(alipay_enabled),
      wechat_enabled=VALUES(wechat_enabled), updated_at=VALUES(updated_at)`)
    .run(next.alipayEnabled ? 1 : 0, next.wechatEnabled ? 1 : 0, new Date().toISOString());
  return next;
}
