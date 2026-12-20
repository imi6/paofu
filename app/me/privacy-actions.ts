"use server";

import { revalidatePath } from "next/cache";
import { clearSnapshots } from "@/lib/external-snapshots";
import { clearLegacyCredentials } from "@/lib/member-bykey-store";
import { currentMember } from "@/lib/members";

type PrivacyResult = { ok: true } | { ok: false; reason: "session" | "failed" };

async function clearOwnData(
  expectedMemberId: string,
  clear: (memberId: string) => Promise<void>,
): Promise<PrivacyResult> {
  try {
    const member = await currentMember();
    if (!member || !member.id || member.id !== expectedMemberId) return { ok: false, reason: "session" };
    await clear(member.id);
    revalidatePath("/me");
    revalidatePath("/claim");
    revalidatePath("/bills");
    revalidatePath("/unsettled");
    return { ok: true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export async function clearLegacyCredentialsAction(expectedMemberId: string): Promise<PrivacyResult> {
  return clearOwnData(expectedMemberId, clearLegacyCredentials);
}

export async function clearSnapshotsAction(expectedMemberId: string): Promise<PrivacyResult> {
  return clearOwnData(expectedMemberId, clearSnapshots);
}
