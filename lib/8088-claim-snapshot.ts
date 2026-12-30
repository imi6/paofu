import "server-only";

import { gateway8088AccountHash } from "./apihub-account";
import { saveBindingSnapshot, saveSnapshot } from "./external-snapshots";
import { displaySummary } from "./external-summary";
import { getDatabase } from "./mysql";
import { readGateway8088Account } from "./8088";

/**
 * After an auto-provisioned 8088 seat is claimed, its approved binding already exists.
 * Fetch the 8088 usage once and store both the binding and member query snapshots.
 * Failures must never undo or block the claim itself.
 */
export async function completeGateway8088ClaimSnapshot(
  memberId: string,
  stationId: string,
  credentials: { username: string; password: string },
): Promise<boolean> {
  try {
    const hash = gateway8088AccountHash(credentials.username);
    const binding = await getDatabase().prepare(`SELECT id FROM station_bindings
      WHERE member_id = ? AND station_id = ? AND account_hash = ? AND status = 'approved'`)
      .get<{ id: string }>(memberId, stationId, hash);
    if (!binding) return false;
    const reading = await readGateway8088Account(credentials.username, credentials.password);
    const summary = displaySummary("8088", reading);
    await saveBindingSnapshot(binding.id, memberId, stationId, summary).catch(() => undefined);
    await saveSnapshot(memberId, summary).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
