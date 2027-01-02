import "server-only";

import { translate, type Locale } from "@/lib/i18n";
import { listMembers, membersWithLocalLogin } from "@/lib/members";
import { getDatabase } from "@/lib/mysql";
import { parseEmail } from "@/lib/email-policy";
import { emailHash } from "@/lib/member-email";
import {
  apiHubAccountHash, bykeyAccountHash, g1AccountHash, gateway8088AccountHash, hotkeyAccountHash,
  kangarooAccountHash, lk999AccountHash, nonoapiAccountHash, oaiAccountHash, one19AccountHash,
  supperAccountHash, tmdAccountHash, xlinkAccountHash,
} from "@/lib/apihub-account";
import { membersWithSettlementProfile } from "@/lib/settlement-profile";
import type { Member } from "@/lib/portal-types";

export function memberFilters(q?: string, binding?: string, profile?: string) {
  return {
    q: (q ?? "").trim().slice(0, 80),
    binding: binding === "bound" || binding === "unbound" ? binding : "all",
    profile: profile === "filled" || profile === "empty" ? profile : "all",
  };
}

export const membersPerPage = 30;

export function memberPaging(rowCount: number, pageParam?: string | number | null, perPage = membersPerPage) {
  const pages = Math.max(1, Math.ceil(Math.max(0, rowCount) / perPage));
  const requested = Math.floor(Number(pageParam));
  const page = Number.isFinite(requested) ? Math.min(pages, Math.max(1, requested)) : 1;
  return { page, pages, perPage, start: (page - 1) * perPage, end: page * perPage };
}

export function memberPageHref(
  path: string,
  filters: ReturnType<typeof memberFilters>,
  page: number,
  extra: Record<string, string> = {},
) {
  const params = new URLSearchParams(filters);
  if (page > 1) params.set("page", String(page));
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

function maskedId(id: string) {
  return id.length > 4 ? `••••${id.slice(-4)}` : "••••";
}

function displayMember(member: Member, filled: boolean, hasLocalLogin: boolean) {
  // Telegram-only accounts have the unmasked numeric ID embedded in their default name.
  const id = member.telegramId;
  return {
    id: member.id,
    name: id ? member.name.replaceAll(id, maskedId(id)) : member.name,
    telegram: id ? maskedId(id) : null,
    lastActiveAt: member.lastActiveAt,
    filled,
    hasLocalLogin,
  };
}

async function memberIdsByContact(term: string): Promise<Set<string>> {
  const ids = new Set<string>();
  const db = getDatabase();
  try {
    const email = parseEmail(term);
    const row = await db.prepare("SELECT member_id AS memberId FROM member_emails WHERE email_hash = ?")
      .get<{ memberId: string }>(emailHash(email));
    if (row) ids.add(row.memberId);
  } catch {
    // Not an email address; continue with bound account usernames.
  }
  const hashes = [...new Set([
    apiHubAccountHash(term), one19AccountHash(term), g1AccountHash(term), kangarooAccountHash(term),
    supperAccountHash(term), tmdAccountHash(term), nonoapiAccountHash(term), bykeyAccountHash(term),
    hotkeyAccountHash(term), oaiAccountHash(term), gateway8088AccountHash(term), xlinkAccountHash(term),
    lk999AccountHash(term),
  ])];
  const rows = await db.prepare(`
    SELECT DISTINCT member_id AS memberId FROM station_bindings
    WHERE account_hash IN (${hashes.map(() => "?").join(",")})
  `).all<{ memberId: string }>(...hashes);
  for (const row of rows) ids.add(row.memberId);
  return ids;
}

export async function memberList(filters: ReturnType<typeof memberFilters>) {
  const [all, profiles, localLogins, matchedIds] = await Promise.all([
    listMembers(),
    membersWithSettlementProfile(),
    membersWithLocalLogin().catch(() => new Set<string>()),
    filters.q ? memberIdsByContact(filters.q).catch(() => new Set<string>()) : Promise.resolve(new Set<string>()),
  ]);
  const term = filters.q.toLowerCase();
  const rows = all.filter((member) => {
    if (filters.binding !== "all" && (filters.binding === "bound") !== !!member.telegramId) return false;
    if (filters.profile !== "all" && (filters.profile === "filled") !== profiles.has(member.id)) return false;
    if (!term) return true;
    return matchedIds.has(member.id) || [member.name, member.id, member.telegramId].some((value) => value?.toLowerCase().includes(term));
  }).map((member) => displayMember(member, profiles.has(member.id), localLogins.has(member.id)));
  return { total: all.length, rows };
}

export function memberLabels(locale: Locale) {
  return {
    telegram: translate(locale, "Telegram 绑定", "Telegram link"),
    linked: translate(locale, "已绑定", "Linked"),
    unlinked: translate(locale, "未绑定", "Not linked"),
    payout: translate(locale, "收款信息", "Payout details"),
    filled: translate(locale, "已填写", "Provided"),
    empty: translate(locale, "未填写", "Not provided"),
    lastActive: translate(locale, "最近活跃", "Last active"),
  };
}

const timeOptions: Intl.DateTimeFormatOptions = {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
};
const beijing = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", timeOptions),
  en: new Intl.DateTimeFormat("en", timeOptions),
};

export function memberTime(value: string, locale: Locale = "zh-CN") {
  const time = Date.parse(value);
  return Number.isFinite(time) ? beijing[locale].format(time) : translate(locale, "暂无记录", "No record");
}

function csvCell(value: string) {
  const text = value.replace(/[\x00-\x1f\x7f]/g, " ");
  const prefix = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

export function membersCsv(rows: Awaited<ReturnType<typeof memberList>>["rows"], locale: Locale = "zh-CN") {
  const labels = memberLabels(locale);
  const lines = [[
    translate(locale, "会员编号", "Member ID"), translate(locale, "会员名称", "Member name"),
    labels.telegram, labels.payout, translate(locale, "最近活跃（北京时间）", "Last active (Beijing time)"),
  ]];
  for (const row of rows) {
    lines.push([
      row.id, row.name, row.telegram ? labels.linked : labels.unlinked,
      row.filled ? labels.filled : labels.empty, memberTime(row.lastActiveAt, locale),
    ]);
  }
  return "\uFEFF" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
