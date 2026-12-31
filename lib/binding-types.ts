export type BindingStatus = "pending" | "approved" | "rejected";
export type BindingProvider = "apihub" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "8088" | "xlink" | "lk999";
export type PlatformProvider = BindingProvider | "bykey" | "hotkey" | "oai";
export type BindingView = {
  id: string;
  stationId: string;
  stationName: string;
  accountId: string;
  masked: string;
  status: BindingStatus;
  createdAt: string;
  reviewedAt: string | null;
  rejectionReason?: string | null;
  /** Omitted for APIHub bindings; present for additional providers. */
  provider?: PlatformProvider;
};
export type AdminBinding = BindingView & { memberId: string; memberName: string };

export type AdminPlatformRecord =
  | (AdminBinding & { kind: "binding" })
  | {
      kind: "bykey_snapshot";
      id: string;
      memberId: string;
      memberName: string;
      stationId: "";
      stationName: string;
      accountId: string;
      masked: string;
      status: "snapshot";
      createdAt: string;
      reviewedAt: null;
      provider: "bykey";
    };
export type BindingKnifeSummary = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
};

export const memberBykeyStationId = "__member_bykey__";

export function bindingProviderOf(value: { provider?: PlatformProvider } | null | undefined): PlatformProvider {
  return value?.provider === "119" ? "119"
    : value?.provider === "g1" ? "g1"
      : value?.provider === "kangaroo" ? "kangaroo"
        : value?.provider === "supper" ? "supper"
          : value?.provider === "tmd" ? "tmd"
            : value?.provider === "nonoapi" ? "nonoapi"
      : value?.provider === "bykey" ? "bykey"
      : value?.provider === "hotkey" ? "hotkey"
      : value?.provider === "oai" ? "oai" : value?.provider === "8088" ? "8088" : value?.provider === "xlink" ? "xlink" : value?.provider === "lk999" ? "lk999" : "apihub";
}

export function bindingProviderLabel(provider: PlatformProvider, english: boolean): string {
  if (provider === "119") return english ? "119 platform" : "119 平台";
  if (provider === "g1") return english ? "G1 platform" : "G1 平台";
  if (provider === "kangaroo") return english ? "Kangaroo supplier" : "袋鼠总供货商";
  if (provider === "supper") return english ? "Supper supplier" : "Supper 总供应商";
  if (provider === "tmd") return english ? "TMD supplier" : "TMD 总供应商";
  if (provider === "nonoapi") return english ? "NonoAPI supplier" : "NonoAPI 总供应商";
  if (provider === "bykey") return english ? "Liangxu" : "量序云";
  if (provider === "hotkey") return english ? "Hotkey" : "Hotkey";
  if (provider === "oai") return english ? "OAI supplier" : "OAI 总供应商";
  if (provider === "8088") return english ? "8088 supplier" : "8088 总供货商";
  if (provider === "xlink") return english ? "Xlink supplier" : "Xlink 总供应商";
  if (provider === "lk999") return english ? "lk999 supplier" : "lk999 总供应商";
  return "APIHub";
}
export const accountPage = "https://apihub.nicoai.store/users";

export const rejectionReasons = ["account", "station", "ownership", "other"] as const;

export function bindingReasonText(reason: string | null | undefined, english: boolean): string {
  switch (reason) {
    case "account":
      return english ? "We couldn't find this APIHub account. Please check the account ID." : "未找到该 APIHub 账号，请核对账号后重新提交。";
    case "station":
      return english ? "This account doesn't match the selected station. Please check your selection." : "账号与所选站点不匹配，请核对站点后重新提交。";
    case "ownership":
      return english ? "We couldn't verify that this account belongs to you." : "暂时无法确认该账号归您所有。";
    case "other":
      return english ? "Other reason. Please contact an administrator for details." : "其他原因，请联系管理员了解详情。";
    default:
      return english ? "No reason was recorded. Please contact an administrator for details." : "未记录拒绝原因，请联系管理员了解详情。";
  }
}
