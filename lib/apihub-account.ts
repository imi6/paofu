import { fingerprint } from "./field-vault.cjs";
import type { BindingProvider } from "./binding-types";

// Shared account index for APIHub account ids. Bound accounts (station_bindings)
// and claimed seat credentials must hash identically so the sync worker can map
// an upstream supplier username back to its member without storing raw names.
export const apiHubAccountHash = (accountId: string) => fingerprint("station-binding:apihub", accountId.toLowerCase());

// Additional supplier platforms use their own hash namespace so two providers can
// never collide on the same account identifier.
export const one19AccountHash = (accountId: string) => fingerprint("station-binding:119", accountId.toLowerCase());
export const g1AccountHash = (accountId: string) => fingerprint("station-binding:g1", accountId.toLowerCase());
export const kangarooAccountHash = (accountId: string) => fingerprint("station-binding:kangaroo", accountId.toLowerCase());
export const supperAccountHash = (accountId: string) => fingerprint("station-binding:supper", accountId.toLowerCase());
export const tmdAccountHash = (accountId: string) => fingerprint("station-binding:tmd", accountId.toLowerCase());
export const nonoapiAccountHash = (accountId: string) => fingerprint("station-binding:nonoapi", accountId.toLowerCase());
export const bykeyAccountHash = (accountId: string) => fingerprint("station-binding:bykey", accountId.toLowerCase());
export const hotkeyAccountHash = (accountId: string) => fingerprint("station-binding:hotkey", accountId.toLowerCase());
export const oaiAccountHash = (accountId: string) => fingerprint("station-binding:oai", accountId.toLowerCase());
export const gateway8088AccountHash = (accountId: string) => fingerprint("station-binding:8088", accountId.toLowerCase());
export const xlinkAccountHash = (accountId: string) => fingerprint("station-binding:xlink", accountId.toLowerCase());
export const lk999AccountHash = (accountId: string) => fingerprint("station-binding:lk999", accountId.toLowerCase());

export const bindingAccountHash = (provider: BindingProvider, accountId: string) =>
  provider === "119" ? one19AccountHash(accountId)
    : provider === "g1" ? g1AccountHash(accountId)
      : provider === "kangaroo" ? kangarooAccountHash(accountId)
        : provider === "supper" ? supperAccountHash(accountId)
          : provider === "tmd" ? tmdAccountHash(accountId)
            : provider === "nonoapi" ? nonoapiAccountHash(accountId)
              : provider === "8088" ? gateway8088AccountHash(accountId)
                : provider === "xlink" ? xlinkAccountHash(accountId)
                  : provider === "lk999" ? lk999AccountHash(accountId) : apiHubAccountHash(accountId);
