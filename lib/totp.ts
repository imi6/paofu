import "server-only";
import { Secret, TOTP } from "otpauth";

const period = 30;
const validSecret = /^[A-Z2-7]{32}$/;

function authenticator(secret: string, label = "Member") {
  if (!validSecret.test(secret)) throw new Error("Invalid TOTP key");
  return new TOTP({ secret: Secret.fromBase32(secret), issuer: "Paofu", label, digits: 6, period, algorithm: "SHA1" });
}

export function newTotpSecret(): string { return new Secret({ size: 20 }).base32; }
export function totpUri(secret: string, label: string): string { return authenticator(secret, label).toString(); }
export function totpCode(secret: string, nowMs = Date.now()): string { return authenticator(secret).generate({ timestamp: nowMs }); }

// Callers must atomically persist the accepted step, not only check the six digits.
export function matchTotp(secret: string, code: string, nowMs = Date.now()): number | null {
  if (!validSecret.test(secret) || typeof code !== "string" || !/^\d{6}$/.test(code) || !Number.isSafeInteger(nowMs) || nowMs < 0) return null;
  const delta = authenticator(secret).validate({ token: code, timestamp: nowMs, window: 1 });
  return delta === null ? null : Math.floor(nowMs / (period * 1000)) + delta;
}
