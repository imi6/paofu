import "server-only";

import { g1AccountHash } from "./apihub-account";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { displaySummary } from "./external-summary";
import { readG1Account } from "./g1";
import { getDatabase } from "./mysql";

/**
 * After an auto-provisioned G1 seat is claimed, its approved binding already exists.
 * Fetch the G1 balance once and store both the binding and member query snapshots.
 * Failures must never undo or block the claim itself.
 */
export async function completeG1ClaimSnapshot(
  memberId: string,
  stationId: string,
  credentials: { username: string; password: string },
): Promise<boolean> {
  try {
    const hash = g1AccountHash(credentials.username);
    const binding = await getDatabase().prepare(`SELECT id FROM station_bindings
      WHERE member_id = ? AND station_id = ? AND account_hash = ? AND status = 'approved'`)
      .get<{ id: string }>(memberId, stationId, hash);
    if (!binding) return false;
    const reading = await readG1Account(credentials.username, credentials.password);
    const summary = displaySummary("g1", reading);
    await saveBindingSnapshot(binding.id, memberId, stationId, summary).catch(() => undefined);
    await saveSnapshot(memberId, summary).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
