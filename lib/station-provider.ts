import type { PlatformProvider } from "./binding-types";

export type StationProviderInput = {
  name: string;
  aliases?: readonly string[];
  websiteUrl?: string | null;
};

/**
 * Infers which upstream account provider a station belongs to from its public
 * name, aliases and website. Returns null for stations that do not belong to a
 * supported upstream binding/query provider so unrelated platforms do not show
 * an APIHub binding prompt.
 */
export function stationBindingProvider(station: StationProviderInput): PlatformProvider | null {
  const text = [station.name, ...(station.aliases ?? []), station.websiteUrl ?? ""].join(" ").toLowerCase();
  if (/量序|bykey|liangxu/.test(text)) return "bykey";
  if (/(^|[^0-9])119([^0-9]|$)/.test(text)) return "119";
  if (/(^|[^a-z0-9])g1([^a-z0-9]|$)/.test(text)) return "g1";
  if (/袋鼠|kangaroo/.test(text)) return "kangaroo";
  if (/supper|ccgateways/.test(text)) return "supper";
  if (/(^|[^a-z0-9])tmd([^a-z0-9]|$)|tmdapi/.test(text)) return "tmd";
  if (/nonoapi|nonoapi\.vip|nonoai\.ai/.test(text)) return "nonoapi";
  if (/apihub|nicoai/.test(text)) return "apihub";
  if (/(^|[^0-9])8088([^0-9]|$)/.test(text)) return "8088";
  if (/xlink|paofu\.run/.test(text)) return "xlink";
  if (/lk999|token\.lk999\.ai/.test(text)) return "lk999";
  return null;
}
