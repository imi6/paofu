import type { PublicStation } from "./types";

type PackageSource = Pick<PublicStation, "platformTags" | "requirementText" | "accountTags">;

export function stripPackagePlatformName(station: PackageSource): string {
  let description = station.requirementText.trim();
  for (const platform of station.platformTags) {
    description = description.replace(new RegExp(`^${platform}\\s*(?:[:：-]\\s*)?`, "i"), "").trim();
  }
  return description;
}

export function getStationPackageInfo(station: PackageSource) {
  const description = stripPackagePlatformName(station);
  return {
    description: description || (station.accountTags.length === 0 ? "全模型" : ""),
    tags: station.accountTags,
  };
}

export function formatStationPackage(station: PackageSource): string {
  const packageInfo = getStationPackageInfo(station);
  return [packageInfo.description, ...packageInfo.tags].filter(Boolean).join("、") || "全模型";
}
