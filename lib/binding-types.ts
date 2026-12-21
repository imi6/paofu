export type BindingStatus = "pending" | "approved" | "rejected";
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
};
export type AdminBinding = BindingView & { memberId: string; memberName: string };
export type BindingKnifeSummary = {
  username: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
};

export const memberBykeyStationId = "__member_bykey__";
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
