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
export type AdminBinding = BindingView & { memberId: string; memberName: string; accountId: string };

export const accountPage = "https://apihub.nicoai.store/users";
