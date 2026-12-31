import "server-only";
import type { ApiHubKnifeSummary } from "./apihub-knife";
import type { BykeyKnifeSummary } from "./bykey";
import type { HotkeyPrincipalSummary, HotkeySummary } from "./hotkey";
import type { G1Summary } from "./g1";
import type { KangarooSummary } from "./kangaroo";
import type { SupperSummary } from "./supper";
import type { TmdSummary } from "./tmd";
import type { NonoapiSummary } from "./nonoapi";
import type { OaiMember, OaiSettlement, OaiSummary } from "./oai";
import type { Gateway8088Member, Gateway8088Overview, Gateway8088Summary } from "./8088";
import type { XlinkMember, XlinkSummary, XlinkWithdrawSummary } from "./xlink";
import type { Lk999Member, Lk999Summary, Lk999WithdrawSummary } from "./lk999";
import type { One19ChildAccount, One19KnifeSummary } from "./one19";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { getMissingSupplierVolumeProviders, recordSupplierVolumeSnapshot } from "./supplier-volume";
import { supplierAccountHash } from "./supplier-account-hash";
import type { SupplierCredentialProvider } from "./admin-supplier-credentials";

export type AdminSupplierSnapshotProvider = SupplierCredentialProvider | "apihub" | "hotkey" | "oai" | "8088";

export type AdminSupplierResult =
  | { provider: "bykey"; result: BykeyKnifeSummary }
  | { provider: "119"; result: One19KnifeSummary }
  | { provider: "apihub"; result: ApiHubKnifeSummary }
  | { provider: "g1"; result: G1Summary }
  | { provider: "kangaroo"; result: KangarooSummary }
  | { provider: "supper"; result: SupperSummary }
  | { provider: "tmd"; result: TmdSummary }
  | { provider: "nonoapi"; result: NonoapiSummary }
  | { provider: "hotkey"; result: HotkeySummary | HotkeyPrincipalSummary }
  | { provider: "oai"; result: OaiSummary }
  | { provider: "8088"; result: Gateway8088Summary }
  | { provider: "xlink"; result: XlinkSummary }
  | { provider: "lk999"; result: Lk999Summary };

type SnapshotRow = { provider: string; snapshot_box: Buffer; fetched_at: string };

const context = (provider: AdminSupplierSnapshotProvider) =>
  JSON.stringify(["admin-supplier-snapshot", provider]);
const accountUsernameContext = (accountHash: string) =>
  JSON.stringify(["admin-supplier-account-username", accountHash]);
const usd = /^-?\d+\.\d{4}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function isText(value: unknown, max = 256): value is string {
  return typeof value === "string" && !!value && value.length <= max && !/[\s\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value);
}
// Hotkey 平台子账号名称可能含普通空格；与 lib/hotkey.ts 的 readText 校验保持一致。
function isHotkeyText(value: unknown, max = 256): value is string {
  return typeof value === "string" && !!value && value.length <= max && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value);
}
function isUsd(value: unknown): value is string {
  return typeof value === "string" && usd.test(value);
}
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isFetchedAt(value: unknown): value is string {
  if (typeof value !== "string" || !timestamp.test(value)) return false;
  const date = new Date(value);
  const canonical = value.length === 20 ? value.slice(0, -1) + ".000Z" : value;
  return Number.isFinite(date.getTime()) && date.toISOString() === canonical;
}

function validBykey(value: unknown): BykeyKnifeSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) || !isUsd(row.unsettledUsd) ||
      !isCount(row.entryCount) || !isFetchedAt(row.fetchedAt) || !Array.isArray(row.products) ||
      row.products.length > 20 || row.products.some(product => typeof product !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(product))) {
    return null;
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    products: [...row.products as string[]],
    fetchedAt: row.fetchedAt,
  };
}

function validApiHub(value: unknown): ApiHubKnifeSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) || !isUsd(row.unsettledUsd) ||
      !isCount(row.entryCount) || !isFetchedAt(row.fetchedAt)) return null;
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    fetchedAt: row.fetchedAt,
  };
}

function validHotkey(value: unknown): HotkeySummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.todayUsd) ||
      !isUsd(row.yesterdayUsd) || !isUsd(row.range14dUsd) || !isUsd(row.dailyAvgUsd) ||
      !isCount(row.entryCount) || !isCount(row.accountCount) || !isCount(row.activeCount) ||
      !isFetchedAt(row.fetchedAt)) return null;
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    todayUsd: row.todayUsd,
    yesterdayUsd: row.yesterdayUsd,
    range14dUsd: row.range14dUsd,
    dailyAvgUsd: row.dailyAvgUsd,
    entryCount: row.entryCount,
    accountCount: row.accountCount,
    activeCount: row.activeCount,
    fetchedAt: row.fetchedAt,
  };
}

function validHotkeyPrincipal(value: unknown): HotkeyPrincipalSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) ||
      !isUsd(row.unsettledUsd) || !isCount(row.entryCount) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.members) || row.members.length > 10_000) return null;
  const members = [];
  for (const rawMember of row.members) {
    if (!rawMember || typeof rawMember !== "object" || Array.isArray(rawMember)) return null;
    const member = rawMember as Record<string, unknown>;
    if (!isHotkeyText(member.username, 128) || typeof member.alias !== "string" || member.alias.length > 128 ||
        /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(member.alias) ||
        !isCount(member.accountCount) || !isCount(member.effectiveAccountCount) ||
        !isUsd(member.totalUsd) || !isUsd(member.settledUsd) || !isUsd(member.settleableUsd) ||
        typeof member.disabled !== "boolean") return null;
    members.push({
      username: member.username,
      alias: member.alias,
      accountCount: member.accountCount,
      effectiveAccountCount: member.effectiveAccountCount,
      totalUsd: member.totalUsd,
      settledUsd: member.settledUsd,
      settleableUsd: member.settleableUsd,
      disabled: member.disabled,
    });
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    members,
    fetchedAt: row.fetchedAt,
  };
}

function isCurrencyMap(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).every(([currency, amount]) =>
    /^[A-Za-z]{3,8}$/.test(currency) && isUsd(amount));
}

function optionalText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value);
}

function validOaiMember(value: unknown): OaiMember | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isCount(row.id) || !isHotkeyText(row.username, 128) ||
      !optionalText(row.displayName, 128) || !optionalText(row.principalName, 128) ||
      typeof row.status !== "string" || !/^[a-z_]{1,32}$/.test(row.status) ||
      !Array.isArray(row.enabledKeyTypes) || row.enabledKeyTypes.length > 50 ||
      row.enabledKeyTypes.some(key => typeof key !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(key)) ||
      !isUsd(row.totalUsage) || !isUsd(row.pendingUsage) || !isCurrencyMap(row.paidByCurrency)) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    principalName: row.principalName,
    status: row.status,
    enabledKeyTypes: [...row.enabledKeyTypes as string[]],
    totalUsage: row.totalUsage,
    pendingUsage: row.pendingUsage,
    paidByCurrency: { ...row.paidByCurrency },
  };
}

function validOaiSettlement(value: unknown): OaiSettlement | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isCount(row.id) || !isCount(row.targetId) ||
      !optionalText(row.targetName, 128) || !optionalText(row.principalName, 128) ||
      typeof row.billingMode !== "string" || row.billingMode.length > 32 ||
      !isUsd(row.incrementalUsage) || !isUsd(row.settledAmount) ||
      typeof row.currencyCode !== "string" || !/^[A-Za-z]{0,8}$/.test(row.currencyCode) ||
      typeof row.status !== "string" || row.status.length > 32 ||
      !optionalText(row.remark, 512) || typeof row.createdAt !== "string" || row.createdAt.length > 64) return null;
  return {
    id: row.id,
    targetId: row.targetId,
    targetName: row.targetName,
    principalName: row.principalName,
    billingMode: row.billingMode,
    incrementalUsage: row.incrementalUsage,
    settledAmount: row.settledAmount,
    currencyCode: row.currencyCode,
    status: row.status,
    remark: row.remark,
    createdAt: row.createdAt,
  };
}

function validOai(value: unknown): OaiSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) ||
      !isUsd(row.unsettledUsd) || !isCount(row.entryCount) || !isCount(row.memberCount) ||
      !isCount(row.activeCount) || !isCurrencyMap(row.paidByCurrency) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.members) || row.members.length > 10_000 ||
      !Array.isArray(row.settlements) || row.settlements.length > 500) return null;
  const members: OaiMember[] = [];
  for (const rawMember of row.members) {
    const member = validOaiMember(rawMember);
    if (!member) return null;
    members.push(member);
  }
  const settlements: OaiSettlement[] = [];
  for (const rawSettlement of row.settlements) {
    const settlement = validOaiSettlement(rawSettlement);
    if (!settlement) return null;
    settlements.push(settlement);
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    memberCount: row.memberCount,
    activeCount: row.activeCount,
    paidByCurrency: { ...row.paidByCurrency },
    members,
    settlements,
    fetchedAt: row.fetchedAt,
  };
}

function validGateway8088Member(value: unknown): Gateway8088Member | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isCount(row.id) || !isHotkeyText(row.username, 128) || !optionalText(row.displayName, 128) ||
      typeof row.role !== "string" || row.role.length > 32 ||
      typeof row.active !== "boolean" || typeof row.allowFastBrush !== "boolean" ||
      !Array.isArray(row.allowedProviders) || row.allowedProviders.length > 64 ||
      row.allowedProviders.some(item => typeof item !== "string" || !/^[A-Za-z0-9_.-]{1,40}$/.test(item)) ||
      typeof row.canCreateUser !== "boolean" ||
      (row.parentId !== null && !isCount(row.parentId)) || !isCount(row.depth) ||
      !isCount(row.accountCount) || !isCount(row.accountCountTotal) ||
      !isUsd(row.costUsd) || !isUsd(row.costUsdTotal) || !isCount(row.descendantCount) ||
      typeof row.createdAt !== "string" || row.createdAt.length > 64) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    active: row.active,
    allowFastBrush: row.allowFastBrush,
    allowedProviders: [...row.allowedProviders as string[]],
    canCreateUser: row.canCreateUser,
    parentId: row.parentId,
    depth: row.depth,
    accountCount: row.accountCount,
    accountCountTotal: row.accountCountTotal,
    costUsd: row.costUsd,
    costUsdTotal: row.costUsdTotal,
    descendantCount: row.descendantCount,
    createdAt: row.createdAt,
  };
}

function validGateway8088Overview(value: unknown): Gateway8088Overview | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isUsd(row.todayCostCny) || !isUsd(row.weekCostCny) ||
      !isUsd(row.totalCostBeforeCutover) || !isUsd(row.totalCostFromCutover)) return null;
  return {
    todayCostCny: row.todayCostCny,
    weekCostCny: row.weekCostCny,
    totalCostBeforeCutover: row.totalCostBeforeCutover,
    totalCostFromCutover: row.totalCostFromCutover,
  };
}

function validGateway8088(value: unknown): Gateway8088Summary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) ||
      !isUsd(row.unsettledUsd) || !isCount(row.entryCount) || !isCount(row.memberCount) ||
      !isCount(row.activeCount) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.members) || row.members.length > 10_000 ||
      (row.overview !== null && !validGateway8088Overview(row.overview))) return null;
  const members: Gateway8088Member[] = [];
  for (const rawMember of row.members) {
    const member = validGateway8088Member(rawMember);
    if (!member) return null;
    members.push(member);
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    memberCount: row.memberCount,
    activeCount: row.activeCount,
    members,
    overview: row.overview === null ? null : validGateway8088Overview(row.overview),
    fetchedAt: row.fetchedAt,
  };
}

function validXlinkMember(value: unknown): XlinkMember | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isHotkeyText(row.username, 128) || !optionalText(row.displayName, 128) ||
      typeof row.role !== "string" || row.role.length > 32 ||
      typeof row.enabled !== "boolean" || !isCount(row.maxChildren) ||
      !isCount(row.activeAccounts) || !isCount(row.totalAccounts) ||
      !isCount(row.requests) || !isCount(row.succeededRequests) || !isCount(row.tokens) ||
      !isUsd(row.selfUsd) || !isUsd(row.subtreeUsd) ||
      typeof row.createdAt !== "string" || row.createdAt.length > 64) return null;
  return {
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    enabled: row.enabled,
    maxChildren: row.maxChildren,
    activeAccounts: row.activeAccounts,
    totalAccounts: row.totalAccounts,
    requests: row.requests,
    succeededRequests: row.succeededRequests,
    tokens: row.tokens,
    selfUsd: row.selfUsd,
    subtreeUsd: row.subtreeUsd,
    createdAt: row.createdAt,
  };
}

function validXlinkWithdraw(value: unknown): XlinkWithdrawSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isUsd(row.totalUsageUsd) || !isUsd(row.settledUsageUsd) || !isUsd(row.pendingUsageUsd) ||
      !isUsd(row.availableUsageUsd) || !isUsd(row.availablePayoutUsd) || !isUsd(row.minWithdrawUsd) ||
      typeof row.withdrawEnabled !== "boolean" || typeof row.hasPendingOrder !== "boolean" ||
      typeof row.customerRate !== "string" || row.customerRate.length > 32 ||
      typeof row.fxRate !== "string" || row.fxRate.length > 32) return null;
  return {
    totalUsageUsd: row.totalUsageUsd,
    settledUsageUsd: row.settledUsageUsd,
    pendingUsageUsd: row.pendingUsageUsd,
    availableUsageUsd: row.availableUsageUsd,
    availablePayoutUsd: row.availablePayoutUsd,
    minWithdrawUsd: row.minWithdrawUsd,
    withdrawEnabled: row.withdrawEnabled,
    hasPendingOrder: row.hasPendingOrder,
    customerRate: row.customerRate,
    fxRate: row.fxRate,
  };
}

function validXlink(value: unknown): XlinkSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) ||
      !isUsd(row.unsettledUsd) || !isCount(row.entryCount) || !isCount(row.memberCount) ||
      !isCount(row.activeCount) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.members) || row.members.length > 10_000 ||
      (row.withdraw !== null && !validXlinkWithdraw(row.withdraw))) return null;
  const members: XlinkMember[] = [];
  for (const rawMember of row.members) {
    const member = validXlinkMember(rawMember);
    if (!member) return null;
    members.push(member);
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    memberCount: row.memberCount,
    activeCount: row.activeCount,
    members,
    withdraw: row.withdraw === null ? null : validXlinkWithdraw(row.withdraw),
    fetchedAt: row.fetchedAt,
  };
}

function validLk999Member(value: unknown): Lk999Member | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isHotkeyText(row.username, 128) || typeof row.enabled !== "boolean" ||
      typeof row.locked !== "boolean" || !isCount(row.status) ||
      !isUsd(row.balanceUsd) || !isUsd(row.totalUsd) || !isUsd(row.weekUsd) ||
      !isCount(row.accountTotal) || !isCount(row.accountOnline) || !isCount(row.accountRows) ||
      typeof row.createdAt !== "string" || row.createdAt.length > 64 ||
      typeof row.lastLoginAt !== "string" || row.lastLoginAt.length > 64) return null;
  return {
    username: row.username,
    enabled: row.enabled,
    locked: row.locked,
    status: row.status,
    balanceUsd: row.balanceUsd,
    totalUsd: row.totalUsd,
    weekUsd: row.weekUsd,
    accountTotal: row.accountTotal,
    accountOnline: row.accountOnline,
    accountRows: row.accountRows,
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
  };
}

function validLk999Withdraw(value: unknown): Lk999WithdrawSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isUsd(row.balanceUsd) || !isCount(row.openSettlements)) return null;
  return { balanceUsd: row.balanceUsd, openSettlements: row.openSettlements };
}

function validLk999(value: unknown): Lk999Summary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) ||
      !isUsd(row.unsettledUsd) || !isCount(row.entryCount) || !isCount(row.memberCount) ||
      !isCount(row.activeCount) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.members) || row.members.length > 10_000 ||
      (row.withdraw !== null && !validLk999Withdraw(row.withdraw))) return null;
  const members: Lk999Member[] = [];
  for (const rawMember of row.members) {
    const member = validLk999Member(rawMember);
    if (!member) return null;
    members.push(member);
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    memberCount: row.memberCount,
    activeCount: row.activeCount,
    members,
    withdraw: row.withdraw === null ? null : validLk999Withdraw(row.withdraw),
    fetchedAt: row.fetchedAt,
  };
}

function validG1(value: unknown): G1Summary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validKangaroo(value: unknown): KangarooSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validSupper(value: unknown): SupperSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validTmd(value: unknown): TmdSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validNonoapi(value: unknown): NonoapiSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isFetchedAt(row.fetchedAt) ||
      !Array.isArray(row.users) || row.users.length > 10_000) return null;
  const users = [];
  for (const rawUser of row.users) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) return null;
    const user = rawUser as Record<string, unknown>;
    if (!isText(user.username, 128) || !isUsd(user.totalUsd)) return null;
    users.push({ username: user.username, totalUsd: user.totalUsd });
  }
  return { username: row.username, totalUsd: row.totalUsd, users, fetchedAt: row.fetchedAt };
}

function validChild(value: unknown): One19ChildAccount | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username) || !isUsd(row.modelBillUsd) ||
      !(row.pricedPayableUsd === null || isUsd(row.pricedPayableUsd)) ||
      !isCount(row.pendingCount) || !isUsd(row.prepaidUsd) || !isUsd(row.settledUsd) ||
      !isUsd(row.unsettledUsd) || !isCount(row.entryCount)) return null;
  return {
    username: row.username,
    modelBillUsd: row.modelBillUsd,
    pricedPayableUsd: row.pricedPayableUsd as string | null,
    pendingCount: row.pendingCount,
    prepaidUsd: row.prepaidUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
  };
}

function validOne19(value: unknown): One19KnifeSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isText(row.username, 128) || !isUsd(row.totalUsd) || !isUsd(row.settledUsd) || !isUsd(row.unsettledUsd) ||
      !isCount(row.entryCount) || !isFetchedAt(row.fetchedAt) || !Array.isArray(row.children) ||
      row.children.length > 10_000) return null;
  const children: One19ChildAccount[] = [];
  for (const child of row.children) {
    const parsed = validChild(child);
    if (!parsed) return null;
    children.push(parsed);
  }
  return {
    username: row.username,
    totalUsd: row.totalUsd,
    settledUsd: row.settledUsd,
    unsettledUsd: row.unsettledUsd,
    entryCount: row.entryCount,
    fetchedAt: row.fetchedAt,
    children,
  };
}

type AnySupplierResult =
  | BykeyKnifeSummary | One19KnifeSummary | ApiHubKnifeSummary | G1Summary
  | KangarooSummary | SupperSummary | TmdSummary | NonoapiSummary | HotkeySummary | HotkeyPrincipalSummary | OaiSummary | Gateway8088Summary | XlinkSummary | Lk999Summary;

function validateAdminSupplierResult(provider: AdminSupplierSnapshotProvider, result: unknown): AnySupplierResult | null {
  return provider === "bykey" ? validBykey(result)
    : provider === "119" ? validOne19(result)
      : provider === "apihub" ? validApiHub(result)
        : provider === "g1" ? validG1(result)
          : provider === "kangaroo" ? validKangaroo(result)
            : provider === "supper" ? validSupper(result)
              : provider === "tmd" ? validTmd(result)
                : provider === "oai" ? validOai(result)
                  : provider === "8088" ? validGateway8088(result)
                    : provider === "xlink" ? validXlink(result)
                      : provider === "lk999" ? validLk999(result)
                    : provider === "hotkey" ? (validHotkey(result) ?? validHotkeyPrincipal(result)) : validNonoapi(result);
}

export async function saveAdminSupplierSnapshot(provider: "bykey", result: BykeyKnifeSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "119", result: One19KnifeSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "apihub", result: ApiHubKnifeSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "g1", result: G1Summary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "kangaroo", result: KangarooSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "supper", result: SupperSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "tmd", result: TmdSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "nonoapi", result: NonoapiSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "hotkey", result: HotkeyPrincipalSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "oai", result: OaiSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "8088", result: Gateway8088Summary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "xlink", result: XlinkSummary): Promise<void>;
export async function saveAdminSupplierSnapshot(provider: "lk999", result: Lk999Summary): Promise<void>;
export async function saveAdminSupplierSnapshot(
  provider: AdminSupplierSnapshotProvider,
  result: BykeyKnifeSummary | One19KnifeSummary | ApiHubKnifeSummary | G1Summary | KangarooSummary | SupperSummary | TmdSummary | NonoapiSummary | HotkeyPrincipalSummary | OaiSummary | Gateway8088Summary | XlinkSummary | Lk999Summary,
): Promise<void> {
  const validated = validateAdminSupplierResult(provider, result);
  if (!validated) throw new TypeError("Invalid admin supplier result");
  const box = seal(JSON.stringify({ provider, result: validated }), context(provider));
  const db = getDatabase();
  await db.prepare(`INSERT INTO admin_supplier_snapshots (provider, snapshot_box, fetched_at)
    VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE snapshot_box=VALUES(snapshot_box), fetched_at=VALUES(fetched_at)`)
    .run(provider, box, validated.fetchedAt);
  const accountHash = supplierAccountHash(provider, validated.username);
  const usernameBox = seal(validated.username, accountUsernameContext(accountHash));
  await db.prepare(`INSERT INTO admin_supplier_account_snapshots
    (provider, account_hash, username_box, snapshot_box, fetched_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE username_box=VALUES(username_box), snapshot_box=VALUES(snapshot_box),
      fetched_at=VALUES(fetched_at), updated_at=VALUES(updated_at)`)
    .run(provider, accountHash, usernameBox, box, validated.fetchedAt, new Date().toISOString());
  if (provider !== "hotkey" && provider !== "oai") {
    await recordSupplierVolumeSnapshot(provider as Exclude<AdminSupplierSnapshotProvider, "hotkey" | "oai">, validated.username, validated.totalUsd, validated.fetchedAt);
  }
}

export async function getAdminSupplierSnapshot(provider: "bykey"): Promise<BykeyKnifeSummary | null>;
export async function getAdminSupplierSnapshot(provider: "119"): Promise<One19KnifeSummary | null>;
export async function getAdminSupplierSnapshot(provider: "apihub"): Promise<ApiHubKnifeSummary | null>;
export async function getAdminSupplierSnapshot(provider: "g1"): Promise<G1Summary | null>;
export async function getAdminSupplierSnapshot(provider: "kangaroo"): Promise<KangarooSummary | null>;
export async function getAdminSupplierSnapshot(provider: "supper"): Promise<SupperSummary | null>;
export async function getAdminSupplierSnapshot(provider: "tmd"): Promise<TmdSummary | null>;
export async function getAdminSupplierSnapshot(provider: "nonoapi"): Promise<NonoapiSummary | null>;
export async function getAdminSupplierSnapshot(provider: "hotkey"): Promise<HotkeyPrincipalSummary | null>;
export async function getAdminSupplierSnapshot(provider: "oai"): Promise<OaiSummary | null>;
export async function getAdminSupplierSnapshot(provider: "8088"): Promise<Gateway8088Summary | null>;
export async function getAdminSupplierSnapshot(provider: "xlink"): Promise<XlinkSummary | null>;
export async function getAdminSupplierSnapshot(provider: "lk999"): Promise<Lk999Summary | null>;
export async function getAdminSupplierSnapshot(
  provider: AdminSupplierSnapshotProvider,
): Promise<BykeyKnifeSummary | One19KnifeSummary | ApiHubKnifeSummary | G1Summary | KangarooSummary | SupperSummary | TmdSummary | NonoapiSummary | HotkeySummary | HotkeyPrincipalSummary | OaiSummary | Gateway8088Summary | XlinkSummary | Lk999Summary | null>;
export async function getAdminSupplierSnapshot(
  provider: AdminSupplierSnapshotProvider,
): Promise<BykeyKnifeSummary | One19KnifeSummary | ApiHubKnifeSummary | G1Summary | KangarooSummary | SupperSummary | TmdSummary | NonoapiSummary | HotkeySummary | HotkeyPrincipalSummary | OaiSummary | Gateway8088Summary | XlinkSummary | Lk999Summary | null> {
  const row = await getDatabase().prepare(
    "SELECT provider, snapshot_box, fetched_at FROM admin_supplier_snapshots WHERE provider = ?",
  ).get<SnapshotRow>(provider);
  if (!row || row.provider !== provider) return null;
  let plaintext: Buffer | null = null;
  try {
    plaintext = open(row.snapshot_box, context(provider));
    const parsed = JSON.parse(plaintext.toString("utf8")) as { provider?: unknown; result?: unknown };
    if (parsed.provider !== provider) return null;
    const result = validateAdminSupplierResult(provider, parsed.result);
    if (!result || result.fetchedAt !== row.fetched_at) return null;
    return result;
  } catch {
    return null;
  } finally {
    plaintext?.fill(0);
  }
}

export type AdminSupplierAccountSummary = {
  accountHash: string;
  username: string;
  fetchedAt: string;
};

type AccountSnapshotRow = {
  account_hash: string;
  username_box: Buffer;
  snapshot_box: Buffer;
  fetched_at: string;
};

function readAccountUsername(row: Pick<AccountSnapshotRow, "account_hash" | "username_box">): string | null {
  let plaintext: Buffer | null = null;
  try {
    plaintext = open(row.username_box, accountUsernameContext(row.account_hash));
    return plaintext.toString("utf8");
  } catch {
    return null;
  } finally {
    plaintext?.fill(0);
  }
}

/** Copies the current latest snapshot into the per-account history table (one-time backfill). */
async function ensureAccountSnapshot(provider: AdminSupplierSnapshotProvider): Promise<void> {
  const db = getDatabase();
  const latest = await db.prepare(
    "SELECT provider, snapshot_box, fetched_at FROM admin_supplier_snapshots WHERE provider = ?",
  ).get<SnapshotRow>(provider);
  if (!latest || latest.provider !== provider) return;
  let plaintext: Buffer | null = null;
  try {
    plaintext = open(latest.snapshot_box, context(provider));
    const parsed = JSON.parse(plaintext.toString("utf8")) as { provider?: unknown; result?: unknown };
    if (parsed.provider !== provider) return;
    const result = validateAdminSupplierResult(provider, parsed.result);
    if (!result || result.fetchedAt !== latest.fetched_at) return;
    const accountHash = supplierAccountHash(provider, result.username);
    const usernameBox = seal(result.username, accountUsernameContext(accountHash));
    await db.prepare(`INSERT INTO admin_supplier_account_snapshots
      (provider, account_hash, username_box, snapshot_box, fetched_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE username_box=VALUES(username_box), snapshot_box=VALUES(snapshot_box),
        fetched_at=VALUES(fetched_at), updated_at=VALUES(updated_at)`)
      .run(provider, accountHash, usernameBox, latest.snapshot_box, latest.fetched_at, new Date().toISOString());
    if (provider === "apihub") {
      const existing = await db.prepare("SELECT 1 FROM apihub_supplier_accounts WHERE master_hash = ? LIMIT 1")
        .get(accountHash);
      if (!existing) {
        await db.prepare(`INSERT IGNORE INTO apihub_supplier_accounts
          (master_hash, account_hash, username_box, summary_box, fetched_at)
          SELECT ?, account_hash, username_box, summary_box, fetched_at FROM apihub_suppliers`)
          .run(accountHash);
      }
    }
    if (provider === "bykey") {
      const existing = await db.prepare("SELECT 1 FROM bykey_person_usage_accounts WHERE master_hash = ? LIMIT 1")
        .get(accountHash);
      if (!existing) {
        await db.prepare(`INSERT IGNORE INTO bykey_person_usage_accounts
          (master_hash, product, username, name, team, ui_role, accounts, requests, tokens, usd, cny, has_data, from_date, to_date, fetched_at)
          SELECT ?, product, username, name, team, ui_role, accounts, requests, tokens, usd, cny, has_data, from_date, to_date, fetched_at
          FROM bykey_person_usage`)
          .run(accountHash);
      }
    }
  } catch {
    // Never break the page because of one unreadable legacy snapshot.
  } finally {
    plaintext?.fill(0);
  }
}

/** Lists master supplier accounts that have a saved query snapshot for this provider. */
export async function listAdminSupplierAccounts(
  provider: AdminSupplierSnapshotProvider,
): Promise<AdminSupplierAccountSummary[]> {
  await ensureAccountSnapshot(provider);
  const rows = await getDatabase().prepare(`SELECT account_hash, username_box, snapshot_box, fetched_at
    FROM admin_supplier_account_snapshots WHERE provider = ? ORDER BY fetched_at DESC, account_hash`)
    .all<{ account_hash: string; username_box: Buffer; snapshot_box: Buffer; fetched_at: string }>(provider);
  const accounts: AdminSupplierAccountSummary[] = [];
  for (const row of rows) {
    const username = readAccountUsername(row);
    if (!username) continue;
    // Hotkey 子账号同步曾经写入同一张历史表；历史总账号只保留总供应商（主账号）快照。
    if (provider === "hotkey" && !isHotkeyPrincipalSnapshot(row.snapshot_box)) continue;
    accounts.push({ accountHash: row.account_hash, username, fetchedAt: row.fetched_at });
  }
  return accounts;
}

function isHotkeyPrincipalSnapshot(snapshotBox: Buffer): boolean {
  let plaintext: Buffer | null = null;
  try {
    plaintext = open(snapshotBox, context("hotkey"));
    const parsed = JSON.parse(plaintext.toString("utf8")) as { provider?: unknown; result?: unknown };
    if (parsed.provider !== "hotkey") return false;
    const result = validateAdminSupplierResult("hotkey", parsed.result);
    return !!result && "members" in result;
  } catch {
    return false;
  } finally {
    plaintext?.fill(0);
  }
}

export async function getAdminSupplierAccountSnapshot(
  provider: "hotkey",
  accountHash: string,
): Promise<HotkeySummary | HotkeyPrincipalSummary | null>;
export async function getAdminSupplierAccountSnapshot(
  provider: AdminSupplierSnapshotProvider,
  accountHash: string,
): Promise<AnySupplierResult | null>;
export async function getAdminSupplierAccountSnapshot(
  provider: AdminSupplierSnapshotProvider,
  accountHash: string,
): Promise<AnySupplierResult | null> {
  if (!/^[0-9a-f]{64}$/.test(accountHash)) return null;
  const row = await getDatabase().prepare(`SELECT account_hash, username_box, snapshot_box, fetched_at
    FROM admin_supplier_account_snapshots WHERE provider = ? AND account_hash = ?`)
    .get<AccountSnapshotRow>(provider, accountHash);
  if (!row || row.account_hash !== accountHash) return null;
  let plaintext: Buffer | null = null;
  try {
    plaintext = open(row.snapshot_box, context(provider));
    const parsed = JSON.parse(plaintext.toString("utf8")) as { provider?: unknown; result?: unknown };
    if (parsed.provider !== provider) return null;
    const result = validateAdminSupplierResult(provider, parsed.result);
    if (!result || result.fetchedAt !== row.fetched_at) return null;
    if (supplierAccountHash(provider, result.username) !== accountHash) return null;
    return result;
  } catch {
    return null;
  } finally {
    plaintext?.fill(0);
  }
}

/** Seeds lifetime supplier volume rows from snapshots saved before volume tracking existed. */
export async function backfillSupplierVolumeTotals(): Promise<void> {
  const missing = await getMissingSupplierVolumeProviders();
  if (!missing.length) return;
  const readSnapshot = getAdminSupplierSnapshot as (
    provider: (typeof missing)[number],
  ) => Promise<{ username: string; totalUsd: string; fetchedAt: string } | null>;
  for (const provider of missing) {
    try {
      const snapshot = await readSnapshot(provider);
      if (!snapshot) continue;
      await recordSupplierVolumeSnapshot(provider, snapshot.username, snapshot.totalUsd, snapshot.fetchedAt);
    } catch {
      // Leave this provider to the next sync or page load; never break the page.
    }
  }
}
