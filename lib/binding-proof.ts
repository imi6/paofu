import "server-only";
import { parseExternalSummary, type ExternalSummary } from "./external-summary";
import { open, seal } from "./field-vault.cjs";

const lifetime = 10 * 60_000;
// Worst case (128 CJK account + 256 CJK password) seals to under 1.7 KB; keep
// the 2 KB ceiling so truncated or oversized receipts are rejected up front.
const maxProofLength = 2048;
const context = (memberId: string) => JSON.stringify(["apihub-binding-proof", memberId]);
const one19Context = (memberId: string) => JSON.stringify(["119-binding-proof", memberId]);
const g1Context = (memberId: string) => JSON.stringify(["g1-binding-proof", memberId]);
const kangarooContext = (memberId: string) => JSON.stringify(["kangaroo-binding-proof", memberId]);
const supperContext = (memberId: string) => JSON.stringify(["supper-binding-proof", memberId]);
const tmdContext = (memberId: string) => JSON.stringify(["tmd-binding-proof", memberId]);
const nonoapiContext = (memberId: string) => JSON.stringify(["nonoapi-binding-proof", memberId]);
const gateway8088Context = (memberId: string) => JSON.stringify(["8088-binding-proof", memberId]);
const xlinkContext = (memberId: string) => JSON.stringify(["xlink-binding-proof", memberId]);
const lk999Context = (memberId: string) => JSON.stringify(["lk999-binding-proof", memberId]);
const maxOne19ProofLength = 4096;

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


export type VerifiedOne19Binding = VerifiedBinding & { summary: ExternalSummary };

// Short-lived receipt for a verified 119 supplier account. The already-masked
// summary travels inside the sealed blob so linking can persist the binding
// snapshot without another upstream sign-in.
export function one19BindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "119") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), one19Context(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedOne19Binding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), one19Context(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "119" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function g1BindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "g1") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), g1Context(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedG1Binding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), g1Context(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "g1" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function kangarooBindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "kangaroo") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), kangarooContext(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedKangarooBinding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), kangarooContext(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "kangaroo" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function supperBindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "supper") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), supperContext(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedSupperBinding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), supperContext(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "supper" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function tmdBindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "tmd") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), tmdContext(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedTmdBinding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), tmdContext(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "tmd" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function nonoapiBindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "nonoapi") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), nonoapiContext(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedNonoapiBinding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), nonoapiContext(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "nonoapi" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function gateway8088BindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "8088") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), gateway8088Context(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedGateway8088Binding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), gateway8088Context(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "8088" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function xlinkBindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "xlink") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), xlinkContext(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function lk999BindingProof(memberId: string, accountId: string, password: string, summary: ExternalSummary): string {
  if (typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) {
    throw new TypeError("Invalid binding proof input");
  }
  const parsed = parseExternalSummary(summary);
  if (parsed.provider !== "lk999") throw new TypeError("Invalid binding proof input");
  const proof = seal(JSON.stringify({ accountId, password, summary: parsed, issued: Date.now() }), lk999Context(memberId))
    .toString("base64url");
  if (proof.length > maxOne19ProofLength) throw new RangeError("Binding proof too large");
  return proof;
}

export function verifiedLk999Binding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), lk999Context(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "lk999" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}

export function verifiedXlinkBinding(memberId: string, proof: string): VerifiedOne19Binding | null {
  if (!proof || proof.length > maxOne19ProofLength || !/^[A-Za-z0-9_-]+$/.test(proof)) return null;
  try {
    const bytes = open(Buffer.from(proof, "base64url"), xlinkContext(memberId));
    try {
      const { accountId, password, summary, issued } = JSON.parse(bytes.toString("utf8"));
      const age = Date.now() - issued;
      if (!(Number.isSafeInteger(issued) && age >= 0 && age < lifetime) ||
          typeof accountId !== "string" || !accountId || !wellFormed(accountId) || !validPassword(password)) return null;
      const parsed = parseExternalSummary(summary);
      return parsed.provider === "xlink" ? { accountId, password, summary: parsed } : null;
    } finally { bytes.fill(0); }
  } catch { return null; }
}
