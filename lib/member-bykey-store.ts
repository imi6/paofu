import "server-only";
import { memberBykeyStationId } from "./binding-types";
import { getDatabase } from "./mysql";

export async function clearLegacyCredentials(memberId: string): Promise<void> {
  const db = getDatabase();
  await db.transaction(async () => {
    const owner = await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE")
      .get<{ id: string }>(memberId);
    if (!owner || owner.id !== memberId) throw new Error("Unknown member");

    // Clear child rows first. Only the reserved Liangxu rows are credentials
    // themselves; ordinary platform bindings must survive without their secrets.
    await db.prepare(`DELETE FROM station_binding_secrets WHERE binding_id IN (
      SELECT id FROM station_bindings WHERE member_id=?
    )`).run(memberId);
    await db.prepare("DELETE FROM station_bindings WHERE member_id=? AND station_id=?")
      .run(memberId, memberBykeyStationId);
  });
}
