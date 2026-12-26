import { fingerprint } from "./field-vault.cjs";

/** Stable per-provider fingerprint for a master supplier account (never stores raw usernames). */
export const supplierAccountHash = (provider: string, username: string) =>
  fingerprint("admin-supplier-account", `${provider}:${username}`);
