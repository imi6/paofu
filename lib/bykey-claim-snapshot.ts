import "server-only";

import { bykeyAccountHash } from "./apihub-account";
import { readBykeyBills } from "./bykey";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { displaySummary } from "./external-summary";
import { getDatabase } from "./mysql";
import { YesCaptchaConfigError, type YesCaptchaConfig } from "./yescaptcha-config";
import { getYesCaptchaConfig } from "./yescaptcha-settings";

/**
 * After an auto-provisioned Liangxu seat is claimed, its approved binding already exists.
 * Fetch the Liangxu bills once and store both the binding and member query snapshots.
 * Failures must never undo or block the claim itself.
 */
export async function completeBykeyClaimSnapshot(
  memberId: string,
  stationId: string,
  credentials: { username: string; password: string },
): Promise<boolean> {
  try {
    const hash = bykeyAccountHash(credentials.username);
    const binding = await getDatabase().prepare(`SELECT id FROM station_bindings
      WHERE member_id = ? AND station_id = ? AND account_hash = ? AND status = 'approved'`)
      .get<{ id: string }>(memberId, stationId, hash);
    if (!binding) return false;
    let config: YesCaptchaConfig | null = null;
    try {
      config = await getYesCaptchaConfig();
    } catch (error) {
      if (!(error instanceof YesCaptchaConfigError)) throw error;
    }
    const reading = await readBykeyBills(credentials.username, credentials.password, config);
    const summary = displaySummary("bykey", reading);
    await saveBindingSnapshot(binding.id, memberId, stationId, summary).catch(() => undefined);
    await saveSnapshot(memberId, summary).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
