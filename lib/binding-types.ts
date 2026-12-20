export type BindingStatus = "pending" | "approved" | "rejected";
export type BindingView = {
  id: string;
  stationId: string;
  stationName: string;
  masked: string;
  status: BindingStatus;
  createdAt: string;
  reviewedAt: string | null;
};
export type AdminBinding = BindingView & { memberId: string; memberName: string; accountId: string; password: string | null };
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
