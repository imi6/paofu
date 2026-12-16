import type { PublicStation } from "./types";
import { displayContent, type Locale } from "./i18n";

type PackageSource = Pick<PublicStation, "platformTags" | "requirementText" | "accountTags">;

export function stripPackagePlatformName(station: PackageSource): string {
  let description = station.requirementText.trim();
  for (const platform of station.platformTags) {
    description = description.replace(new RegExp(`^${platform}\\s*(?:[:：-]\\s*)?`, "i"), "").trim();
  }
  return description;
}

export function getStationPackageInfo(station: PackageSource, locale: Locale = "zh-CN") {
  const description = stripPackagePlatformName(station);
  return {
    description: displayContent(description || (station.accountTags.length === 0 ? "全模型" : ""), locale),
    tags: station.accountTags,
  };
}

export function formatStationPackage(station: PackageSource, locale: Locale = "zh-CN"): string {
  const packageInfo = getStationPackageInfo(station, locale);
  return [packageInfo.description, ...packageInfo.tags].filter(Boolean).join(locale === "en" ? ", " : "、") || displayContent("全模型", locale);
}
