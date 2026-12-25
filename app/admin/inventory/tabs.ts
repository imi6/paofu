export type InventoryTab = "stock" | "claimed" | "allocations";

export function inventoryTab(value: unknown): InventoryTab {
  return value === "claimed" || value === "allocations" ? value : "stock";
}

export function inventoryTabHref(
  path: string,
  tab: InventoryTab,
  options: { station?: string | null; page?: number } = {},
): string {
  const query = new URLSearchParams();
  if (tab !== "stock") query.set("tab", tab);
  if (tab === "claimed" && options.station) query.set("station", options.station);
  if (tab === "allocations" && options.page && options.page > 1) query.set("page", String(options.page));
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}
