import "server-only";

import { kangarooAccountHash } from "./apihub-account";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { displaySummary } from "./external-summary";
import { readKangarooAccount } from "./kangaroo";
import { getDatabase } from "./mysql";

/**
 * After an auto-provisioned Kangaroo seat is claimed, its approved binding already exists.
 * Fetch the Kangaroo balance once and store both the binding and member query snapshots.
 * Failures must never undo or block the claim itself.
 */
export async function completeKangarooClaimSnapshot(
  memberId: string,
  stationId: string,
  credentials: { username: string; password: string },
): Promise<boolean> {
  try {
    const hash = kangarooAccountHash(credentials.username);
    const binding = await getDatabase().prepare(`SELECT id FROM station_bindings
      WHERE member_id = ? AND station_id = ? AND account_hash = ? AND status = 'approved'`)
      .get<{ id: string }>(memberId, stationId, hash);
    if (!binding) return false;
    const reading = await readKangarooAccount(credentials.username, credentials.password);
    const summary = displaySummary("kangaroo", reading);
    await saveBindingSnapshot(binding.id, memberId, stationId, summary).catch(() => undefined);
    await saveSnapshot(memberId, summary).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
