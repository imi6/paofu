import type { MarketStation, Stock } from "./portal-types";
import type { PublicStation, SettlementCycle, SiteSettings } from "./types";
import { formatStationPackage } from "./station-package";
import { displayContent, displayTier, displayUnit, i18n, TIER_CATEGORIES, tierCategory, type Locale } from "./i18n";

export const status = { collecting: "收量中", full: "暂时已满", paused: "暂停收量", unknown: "待确认" };
export const service = { coding: "Coding", distillation: "蒸馏" };
export const canClaim = (stock: Stock) => stock.mode === "open" && stock.available > 0;
const statusEn: typeof status = { collecting: "Accepting", full: "Full", paused: "Paused", unknown: "Unconfirmed" };
const serviceEn: typeof service = { coding: "Coding", distillation: "Distillation" };
export const statusLabel = (value: keyof typeof status, locale: Locale = "zh-CN") => (locale === "en" ? statusEn : status)[value];
export const serviceLabel = (value: keyof typeof service, locale: Locale = "zh-CN") => (locale === "en" ? serviceEn : service)[value];
export function settlementCycleLabel(cycle: SettlementCycle | undefined, locale: Locale = "zh-CN") {
  const {t} = i18n(locale);
  return cycle === "t1" ? t("T+1 次日结算", "T+1 next-day settlement") : t("D+0 当日结算", "D+0 same-day settlement");
}
/** 号台结算周期优先于会员账单里选择的随结/日结。 */
export function effectiveSettlementMethod(
  cycle: SettlementCycle | undefined,
  memberMethod: "instant" | "daily" | null,
): "instant" | "daily" | null {
  if (cycle === "d0") return "instant";
  if (cycle === "t1") return "daily";
  return memberMethod;
}
export function stockLabel(stock: Stock, locale: Locale = "zh-CN") {
  const {t} = i18n(locale);
  if (stock.mode === "legacy") return t("沿用旧号", "Existing only");
  if (stock.mode === "paused") return t("暂停领号", "On hold");
  return stock.available ? t(`可领 ${stock.available} 个`, `${stock.available.toLocaleString(locale)} left`) : t("已领完", "Sold out");
}

const timeOptions: Intl.DateTimeFormatOptions = {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
};
const times = { "zh-CN": new Intl.DateTimeFormat("zh-CN", timeOptions), en: new Intl.DateTimeFormat("en", { ...timeOptions, month: "short" }) };
export const beijing = (date: string | null, locale: Locale = "zh-CN") => date ? times[locale].format(new Date(date)) : "";
export const price = (amount: string, locale: Locale = "zh-CN") => Number(amount).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });

export const defaults = { q: "", view: "", tier: "", group: "", platform: "", type: "", status: "", account: "", model: "", unit: "" };
export type Filters = typeof defaults;
export function readFilters(params: URLSearchParams): Filters {
  const result = { ...defaults };
  for (const key of Object.keys(result) as (keyof Filters)[]) result[key] = params.get(key) || "";
  if (!["open", "followed"].includes(result.view)) result.view = "";
  if (!TIER_CATEGORIES.some(category => category === result.group)) result.group = "";
  if (!Object.hasOwn(service, result.type)) result.type = "";
  if (!Object.hasOwn(status, result.status)) result.status = "";
  return result;
}

export function filterStations(stations: MarketStation[], filters: Filters, ids: string[]) {
  const words = filters.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const followed = new Set(ids);
  return stations.filter(s => {
    if (filters.view === "open" && !canClaim(s.stock)) return false;
    if (filters.view === "followed" && !followed.has(s.id)) return false;
    if (filters.status && s.collectionStatus !== filters.status) return false;
    if (filters.type && !s.serviceTypes.some(type => type === filters.type)) return false;
    if (filters.platform && !s.platformTags.some(p => p === filters.platform)) return false;
    if (filters.account && !s.accountTags.includes(filters.account)) return false;
    if (filters.model && !s.modelTags.includes(filters.model) && !s.models.some(m => m.name === filters.model)) return false;
    if (!s.quotes.some(q =>
      (!filters.tier || (q.label || "统一价") === filters.tier) &&
      (!filters.unit || q.unitText === filters.unit) &&
      (!filters.group || tierCategory(q.label, q.unitText) === filters.group)
    )) return false;
    if (!words.length) return true;
    const text = [s.name, ...(s.aliases ?? []), s.modelDescription, s.requirementText, ...s.modelTags, ...s.platformTags, ...s.accountTags,
      ...s.serviceTypes.flatMap(t => [service[t], serviceEn[t]]), ...s.quotes.flatMap(q => [displayTier(q.label), displayTier(q.label, "en"), q.unitText, displayUnit(q.unitText, "en")]),
      ...s.models.flatMap(m => [m.name, ...m.formats])].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function announcement(stations: PublicStation[], settings: SiteSettings, origin: string, locale: Locale = "zh-CN") {
  const {t} = i18n(locale);
  const url = (settings.siteUrl || origin).replace(/\/$/, "");
  const separator = t("、", ", ");
  return [displayContent(settings.siteName, locale), displayContent(settings.introduction, locale), ...stations.map(s => [
    `${s.name}${t("｜", " | ")}${statusLabel(s.collectionStatus, locale)}${s.settlementCycle ? t(` · ${settlementCycleLabel(s.settlementCycle, locale)}`, ` · ${settlementCycleLabel(s.settlementCycle, locale)}`) : s.instantSettlement ? t(" · 随时结算", " · On-demand settlement") : ""}`,
    t("结算价：", "Rates: ") + s.quotes.map(q => {
      const tier = q.label ? `${displayTier(q.label, locale)} ` : "";
      const note = q.note ? t(`（${q.note}）`, ` (${q.note})`) : "";
      return `${tier}¥${price(q.amount, locale)}/${displayUnit(q.unitText, locale)}${note}`;
    }).join(t("；", "; ")),
    s.serviceTypes.length && t("类型：", "Service: ") + s.serviceTypes.map(type => serviceLabel(type, locale)).join(separator),
    s.platformTags.length && t("平台：", "Provider: ") + s.platformTags.join(separator),
    t("模型：", "Models: ") + (s.modelTags.join(separator) || displayContent(s.modelDescription, locale) || t("待补充", "Not specified")),
    t("套餐：", "Plan: ") + formatStationPackage(s, locale), s.publicNote, s.websiteUrl, `${url}/stations/${encodeURIComponent(s.id)}`,
  ].filter(Boolean).join("\n")), displayContent(settings.cooperationText, locale), settings.channelUrl && t("关注频道：", "Channel: ") + settings.channelUrl,
  settings.contactUrl && t("联系咨询：", "Contact: ") + settings.contactUrl].filter(Boolean).join("\n\n");
}
