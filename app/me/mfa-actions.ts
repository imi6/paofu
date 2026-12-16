"use server";

import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import QRCode from "qrcode";
import { fingerprint } from "@/lib/field-vault.cjs";
import { beginEnrollment, confirmEnrollment, disableMfa, isMfaEnabled } from "@/lib/member-mfa";
import { currentMember } from "@/lib/members";
import { requireRecentMember } from "@/lib/session-fresh";

export type MfaCommand =
  | { action: "status" }
  | { action: "begin"; ref: string }
  | { action: "confirm"; ref: string; expiresAt: number; code: string }
  | { action: "disable"; ref: string; code: string };

export type MfaView =
  | { kind: "ready"; enabled: boolean; ref: string }
  | { kind: "setup"; secret: string; qr: string; expiresAt: number; ref: string }
  | { kind: "enabled"; codes: string[] }
  | { kind: "disabled" | "session" | "reauth" | "expired" | "failed" };

const sessionCookie = process.env.NODE_ENV === "production" ? "__Host-ccmax_member" : "ccmax_member";

export async function mfaAction(expectedId: string, command: MfaCommand): Promise<MfaView> {
  try {
    const member = await currentMember();
    if (!member || member.id !== expectedId) return { kind: "session" };
    const session = (await cookies()).get(sessionCookie)?.value;
    if (!session) return { kind: "session" };
    const { id } = member;
    // A new login, even to the same account, cannot continue the old panel's flow.
    const refFor = (step: string, expiresAt?: number) =>
      fingerprint("member-mfa-panel", JSON.stringify([id, session, step, expiresAt]));
    if (command.action === "status") {
      const enabled = await isMfaEnabled(id);
      return { kind: "ready", enabled, ref: refFor(enabled ? "disable" : "begin") };
    }
    if (command.action !== "begin" && command.action !== "confirm" && command.action !== "disable") {
      return { kind: "failed" };
    }
    const expiry = command.action === "confirm" ? command.expiresAt : undefined;
    const expected = refFor(command.action, expiry);
    if (typeof command.ref !== "string" || !/^[a-f0-9]{64}$/.test(command.ref) ||
        !timingSafeEqual(Buffer.from(command.ref), Buffer.from(expected))) return { kind: "session" };
    if (command.action !== "disable" && !(await requireRecentMember(id).catch(() => false))) return { kind: "reauth" };
    if (command.action === "begin") {
      const { secret, uri, expiresAt } = await beginEnrollment(id);
      const qr = await QRCode.toDataURL(uri, { type: "image/png", width: 256, margin: 4 });
      return { kind: "setup", secret, qr, expiresAt, ref: refFor("confirm", expiresAt) };
    }
    if (typeof command.code !== "string" || command.code.length > 128) return { kind: "failed" };
    const code = command.code.trim();
    if (!code) return { kind: "failed" };
    // The service revokes all sessions. Don't mutate cookies or refresh the page
    // here: the member must be able to save the single response with recovery codes.
    if (command.action === "confirm") {
      if (!Number.isSafeInteger(command.expiresAt) || command.expiresAt <= Date.now()) return { kind: "expired" };
      if (!/^\d{6}$/.test(code)) return { kind: "failed" };
      return { kind: "enabled", codes: await confirmEnrollment(id, code) };
    }
    await disableMfa(id, code);
    return { kind: "disabled" };
  } catch {
    // Never expose the submitted code, provisioning URI or service error.
    return { kind: "failed" };
  }
}
