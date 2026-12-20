import "server-only";

import { DataValidationError } from "./db";
import type { EmailIdentity, RegistrationPolicy } from "./registration-types";

const disposableDomains = new Set([
  "10minutemail.com", "10minutemail.net", "10minutemail.org", "dispostable.com",
  "emailondeck.com", "fakeinbox.com", "getnada.com", "grr.la", "guerrillamail.biz",
  "guerrillamail.com", "guerrillamail.de", "guerrillamail.info", "guerrillamail.net",
  "guerrillamail.org", "guerrillamailblock.com", "maildrop.cc", "mailinator.com",
  "mailinator.net", "mailnesia.com", "mohmal.com", "sharklasers.com", "temp-mail.io",
  "temp-mail.org", "tempail.com", "tempmail.com", "tempmail.net", "throwawaymail.com",
  "trashmail.com", "trashmail.net", "yopmail.com", "yopmail.fr", "yopmail.net",
]);

function validDomain(domain: string): boolean {
  if (domain.length > 253) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && /^[a-z]{2,63}$/i.test(labels[labels.length - 1]) &&
    labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function canonicalDomain(domain: string): string {
  const lower = domain.toLowerCase();
  return lower === "googlemail.com" ? "gmail.com" : lower;
}

export function parseEmail(raw: string): EmailIdentity {
  // Validate before trimming or folding: neither controls nor Unicode lookalikes may disappear.
  if (typeof raw !== "string" || /[^\x20-\x7e]/.test(raw)) throw new DataValidationError("邮箱格式不正确。");
  const address = raw.trim().toLowerCase();
  const at = address.indexOf("@");
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (address.length > 254 || at < 1 || at > 64 || !validDomain(domain) ||
      !local.split(/[.+]/).every((part) => /^[a-z0-9!#$%&'*/=?^_`{|}~-]+$/.test(part))) {
    throw new DataValidationError("邮箱格式不正确。");
  }

  const host = canonicalDomain(domain);
  const base = local.split("+", 1)[0];
  const mailbox = host === "gmail.com" ? base.replace(/\./g, "") : base;
  return { address, canonical: `${mailbox}@${host}`, domain };
}

export function parseDomains(raw: string): string[] {
  if (typeof raw !== "string") throw new DataValidationError("邮箱域名格式不正确。");
  const domains = new Set<string>();
  for (const token of raw.split(/[\p{White_Space},，;；]+/u)) {
    if (!token) continue;
    const domain = token.replace(/^@/, "");
    if (!validDomain(domain)) throw new DataValidationError("邮箱域名格式不正确。");
    domains.add(domain.toLowerCase());
    if (domains.size > 100) throw new DataValidationError("邮箱域名最多可设置 100 个。");
  }
  return [...domains];
}

export function emailAllowed(email: EmailIdentity, policy: RegistrationPolicy): boolean {
  const domain = email.domain.toLowerCase();
  const denied = new Set(policy.denyDomains.map(canonicalDomain));
  // Walk whole DNS labels only. An allow rule never overrides a blocked parent.
  for (let suffix = domain; suffix.includes("."); suffix = suffix.slice(suffix.indexOf(".") + 1)) {
    if (denied.has(canonicalDomain(suffix)) || (policy.blockDisposable && disposableDomains.has(suffix))) return false;
  }
  const host = canonicalDomain(domain);
  return !policy.allowDomains.length || policy.allowDomains.some((rule) => canonicalDomain(rule) === host);
}
