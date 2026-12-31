import "server-only";

import { lk999AccountHash } from "./apihub-account";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { displaySummary } from "./external-summary";
import { getDatabase } from "./mysql";
import { readLk999Account } from "./lk999";

/**
 * After an auto-provisioned lk999 seat is claimed, its approved binding already exists.
 * Fetch the lk999 usage once and store both the binding and member query snapshots.
 * Failures must never undo or block the claim itself.
 */
export async function completeLk999ClaimSnapshot(
  memberId: string,
  stationId: string,
  credentials: { username: string; password: string },
): Promise<boolean> {
  try {
    const hash = lk999AccountHash(credentials.username);
    const binding = await getDatabase().prepare(`SELECT id FROM station_bindings
      WHERE member_id = ? AND station_id = ? AND account_hash = ? AND status = 'approved'`)
      .get<{ id: string }>(memberId, stationId, hash);
    if (!binding) return false;
    const reading = await readLk999Account(credentials.username, credentials.password);
    const summary = displaySummary("lk999", reading);
    await saveBindingSnapshot(binding.id, memberId, stationId, summary).catch(() => undefined);
    await saveSnapshot(memberId, summary).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
