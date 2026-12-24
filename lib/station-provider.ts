import type { PlatformProvider } from "./binding-types";

export type StationProviderInput = {
  name: string;
  aliases?: readonly string[];
  websiteUrl?: string | null;
};

/**
 * Infers which upstream account provider a station belongs to from its public
 * name, aliases and website. Stations without a known provider keyword remain
 * on APIHub, which is the site's default account source.
 */
export function stationBindingProvider(station: StationProviderInput): PlatformProvider {
  const text = [station.name, ...(station.aliases ?? []), station.websiteUrl ?? ""].join(" ").toLowerCase();
  if (/量序|bykey|liangxu/.test(text)) return "bykey";
  if (/(^|[^0-9])119([^0-9]|$)/.test(text)) return "119";
  if (/(^|[^a-z0-9])g1([^a-z0-9]|$)/.test(text)) return "g1";
  if (/袋鼠|kangaroo/.test(text)) return "kangaroo";
  return "apihub";
}
