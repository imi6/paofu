import "server-only";
import { open, seal } from "./field-vault.cjs";

const lifetime = 10 * 60_000;
// Worst case (128 CJK account + 256 CJK password) seals to under 1.7 KB; keep
// the 2 KB ceiling so truncated or oversized receipts are rejected up front.
const maxProofLength = 2048;
const context = (memberId: string) => JSON.stringify(["apihub-binding-proof", memberId]);

function wellFormed(value: string) {
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

function validPassword(value: unknown): value is string {
  return typeof value === "string" && !!value && value.length <= 256 && !/\p{Cc}/u.test(value) && wellFormed(value);
}

export type VerifiedBinding = { accountId: string; password: string };

// A short-lived receipt tying one member's just-verified APIHub account (and the
// password proven in that lookup) to the follow-up link step. The password only
// travels inside this vault-sealed blob; never log, display or return it in clear.
export function bindingProof(memberId: string, accountId: string, password: string): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const proof = seal(JSON.stringify({ accountId, password, issued: Date.now() }), context(memberId)).toString("base64url");
  if (proof.length > maxProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedBinding(memberId: string, proof: string): VerifiedBinding | null {
  if (!proof || proof.length > maxProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), context(memberId));
    try {
      const { accountId, password, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      return Number.isSafeInteger(issued) && age >= 0 && age < lifetime &&
        typeof accountId === "string" && !!accountId && wellFormed(accountId) && validPassword(password)
        ? { accountId, password } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}
