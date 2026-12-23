export const accountTabIds = ["overview", "seats", "account", "payout"] as const;
export type AccountTabId = (typeof accountTabIds)[number];

export function isAccountTab(value: string | undefined): value is AccountTabId {
  return value !== undefined && (accountTabIds as readonly string[]).includes(value);
}

// Default to the overview tab; an explicit but invalid tab falls back safely to overview.
export function resolveAccountTab(tab: string | undefined, bind: boolean): AccountTabId {
  if (tab !== undefined) return isAccountTab(tab) ? tab : "overview";
  return bind ? "account" : "overview";
}
