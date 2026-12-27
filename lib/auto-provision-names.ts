import { randomInt } from "node:crypto";

const passwordAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const maxSequence = 999_999;

/** Generates a random password containing lowercase, uppercase and a digit. */
export function generateAutoProvisionPassword(length = 12): string {
  if (!Number.isSafeInteger(length) || length < 12 || length > 128) throw new RangeError("Invalid password length");
  let password = "";
  for (let index = 0; index < length; index++) password += passwordAlphabet[randomInt(passwordAlphabet.length)];
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return generateAutoProvisionPassword(length);
  }
  // Reject a password whose first half repeats immediately (for example abcabc...).
  for (let half = 1; half * 2 <= password.length; half++) {
    if (password.startsWith(password.slice(half, half * 2))) return generateAutoProvisionPassword(length);
  }
  return password;
}

/** Formats the sequential child username: fixed prefix followed by 001, 002, ... */
export function formatAutoProvisionUsername(prefix: string, sequence: number): string {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(prefix)) throw new RangeError("Invalid username prefix");
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > maxSequence) throw new RangeError("Invalid username sequence");
  return `${prefix}${String(sequence).padStart(3, "0")}`;
}

/** Finds the highest existing suffix for the prefix and returns the next username. */
export function nextAutoProvisionUsername(prefix: string, usernames: Iterable<string>): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(prefix)) throw new RangeError("Invalid username prefix");
  const escaped = prefix.replace(/[-\\^$.*+?()[\]{}|]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}(\\d+)$`, "i");
  let highest = 0;
  for (const name of usernames) {
    const match = pattern.exec(name);
    if (!match) continue;
    const sequence = Number(match[1]);
    if (Number.isSafeInteger(sequence) && sequence > highest) highest = sequence;
  }
  if (highest >= maxSequence) return null;
  return formatAutoProvisionUsername(prefix, highest + 1);
}

export { maxSequence as maxAutoProvisionSequence };
