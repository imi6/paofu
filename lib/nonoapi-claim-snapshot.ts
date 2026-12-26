import "server-only";

import { nonoapiAccountHash } from "./apihub-account";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { displaySummary } from "./external-summary";
import { getDatabase } from "./mysql";
import { readNonoapiAccount } from "./nonoapi";

/**
 * After an auto-provisioned NonoAPI seat is claimed, its approved binding already exists.
 * Fetch the NonoAPI usage once and store both the binding and member query snapshots.
 * Failures must never undo or block the claim itself.
 */
export async function completeNonoapiClaimSnapshot(
  memberId: string,
  stationId: string,
  credentials: { username: string; password: string },
): Promise<boolean> {
  try {
    const hash = nonoapiAccountHash(credentials.username);
    const binding = await getDatabase().prepare(`SELECT id FROM station_bindings
      WHERE member_id = ? AND station_id = ? AND account_hash = ? AND status = 'approved'`)
      .get<{ id: string }>(memberId, stationId, hash);
    if (!binding) return false;
    const reading = await readNonoapiAccount(credentials.username, credentials.password);
    const summary = displaySummary("nonoapi", reading);
    await saveBindingSnapshot(binding.id, memberId, stationId, summary).catch(() => undefined);
    await saveSnapshot(memberId, summary).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
