export const SUPPLIER_PROVIDERS = [
  { id: "apihub", zh: "APIHub", en: "APIHub" },
  { id: "bykey", zh: "量序云", en: "Liangxu" },
  { id: "119", zh: "119平台", en: "119 platform" },
  { id: "g1", zh: "G1平台", en: "G1 platform" },
  { id: "kangaroo", zh: "袋鼠总供货商", en: "Kangaroo supplier" },
  { id: "supper", zh: "Supper 总供应商", en: "Supper supplier" },
  { id: "tmd", zh: "TMD 总供应商", en: "TMD supplier" },
  { id: "nonoapi", zh: "NonoAPI 总供应商", en: "NonoAPI supplier" },
  { id: "hotkey", zh: "Hotkey 总供应商", en: "Hotkey supplier" },
  { id: "oai", zh: "OAI 总供应商", en: "OAI supplier" },
  { id: "8088", zh: "8088 总供货商", en: "8088 supplier" },
  { id: "xlink", zh: "Xlink 总供应商", en: "Xlink supplier" },
  { id: "lk999", zh: "lk999 总供应商", en: "lk999 supplier" },
] as const;

export type SupplierProviderId = (typeof SUPPLIER_PROVIDERS)[number]["id"];

export function resolveSupplierProvider(value: string | string[] | undefined): SupplierProviderId {
  const raw = Array.isArray(value) ? value[0] : value;
  return SUPPLIER_PROVIDERS.find(provider => provider.id === raw)?.id ?? SUPPLIER_PROVIDERS[0].id;
}
