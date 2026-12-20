// Mirror parseEmail: send quotas and replacement use canonical, but refs bind to address.
function identity(raw: string) {
  if (/[^\x20-\x7e]/.test(raw)) return null;
  const address = raw.trim().toLowerCase();
  const [local, domain, extra] = address.split("@");
  if (extra !== undefined || !domain || address.length > 254 || local.length > 64 ||
      !local.split(/[.+]/).every(part => /^[a-z0-9!#$%&'*/=?^_`{|}~-]+$/.test(part))) return null;
  const labels = domain.split(".");
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels[labels.length - 1]) ||
      !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  const host = domain === "googlemail.com" ? "gmail.com" : domain;
  const base = local.split("+", 1)[0];
  const mailbox = host === "gmail.com" ? base.replace(/\./g, "") : base;
  return { address, canonical: `${mailbox}@${host}` };
}

export type EmailProgress = {
  address: string;
  canonical: string;
  ref: string;
  resendAt: number;
  expiresAt: number;
};

export function recordSend(entries: EmailProgress[], raw: string, ref: string, delay: number, started: number, now: number) {
  const key = identity(raw);
  if (!key || !ref) return entries;
  // The server starts the ten-minute lifetime before SMTP, not on receipt of the response.
  const expiresAt = started + 10 * 60_000;
  const next = entries.filter(entry => entry.expiresAt > now && entry.canonical !== key.canonical);
  if (expiresAt > now) next.push({ ...key, ref, expiresAt, resendAt: now + delay * 1000 });
  return next;
}

export function emailView(entries: EmailProgress[], raw: string, now: number) {
  const key = identity(raw);
  const entry = key && entries.find(item => item.canonical === key.canonical && item.expiresAt > now);
  return {
    emailProof: entry && entry.address === key?.address ? entry : null,
    resendSeconds: entry ? Math.max(0, Math.ceil((entry.resendAt - now) / 1000)) : 0,
  };
}
