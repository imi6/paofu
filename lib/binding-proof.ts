import "server-only";
import { open, seal } from "./field-vault.cjs";

const lifetime = 10 * 60_000;
const context = (memberId: string) => JSON.stringify(["apihub-binding-proof", memberId]);

// A short-lived receipt for manual review. Never includes a password, upstream token or amount.
export function bindingProof(memberId: string, accountId: string): string {
  return seal(JSON.stringify({ accountId, issued: Date.now() }), context(memberId)).toString("base64url");
}

export function verifiedAccount(memberId: string, proof: string): string | null {
  if (!proof || proof.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), context(memberId));
    try {
      const { accountId, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      return Number.isSafeInteger(issued) && age >= 0 && age < lifetime && typeof accountId === "string" ? accountId : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}
