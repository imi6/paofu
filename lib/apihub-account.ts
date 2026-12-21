import { fingerprint } from "./field-vault.cjs";

// Shared account index for APIHub account ids. Bound accounts (station_bindings)
// and claimed seat credentials must hash identically so the sync worker can map
// an upstream supplier username back to its member without storing raw names.
export const apiHubAccountHash = (accountId: string) => fingerprint("station-binding:apihub", accountId.toLowerCase());
