import type { MarketEvent } from "./portal-types";
export { localizeMessage } from "./i18n-messages";

export type Locale = "zh-CN" | "en";
export const localeCookie = "paofu_locale";
export const defaultLocale: Locale = "zh-CN";

/** An explicit choice wins. Ignore unsupported, invalid and zero-weight language ranges. */
export function resolveLocale(preference?: string | null, accept?: string | null): Locale {
  if (preference === "en" || preference === "zh-CN") return preference;
  let locale = defaultLocale;
  let best = 0;
  for (const range of (accept ?? "").split(",")) {
    const match = /^(en|zh)(?:-[a-z0-9]{1,8})*(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(range.trim());
    if (!match) continue;
    const weight = Number(match[2] ?? 1);
    if (weight > best) {
      best = weight;
      locale = match[1].toLowerCase() === "en" ? "en" : "zh-CN";
    }
  }
  return locale;
}

export function localeFromRequest(request: Request): Locale {
  const value = request.headers.get("cookie")?.split(";").map(part => part.trim())
    .find(part => part.startsWith(localeCookie + "="))?.slice(localeCookie.length + 1);
  return resolveLocale(value, request.headers.get("accept-language"));
}

export function translate(locale: Locale, zh: string, en: string): string {
  if (locale === "en") return en;
  // Recover the original label if the Chinese source contains an invalid NUL.
  if (zh.includes("\u0000")) return en === "Ask about opening an account" ? "开号咨询" : en;
  return zh;
}

export function i18n(locale: Locale) {
  return { locale, t: (zh: string, en: string) => translate(locale, zh, en) };
}

const units = new Map(Object.entries({ 刀: "USD", 积分: "point", 次: "request", 元: "CNY", 个: "unit", 天: "day", 月: "month" }));

export function displayUnit(unit: string | undefined | null, locale: Locale = defaultLocale) {
  if (!unit) return "";
  if (locale !== "en") return unit;
  return units.get(unit) ?? unit;
}

export function displayTier(label: string | undefined | null, locale: Locale = defaultLocale) {
  return !label || label === "统一价" ? translate(locale, "统一价", "Flat rate") : label;
}

export type TierCategory = "ultra" | "pro" | "flat" | "points" | "account";
export const TIER_CATEGORIES: TierCategory[] = ["ultra", "pro", "flat", "points", "account"];

export function tierCategory(label: string | undefined | null, unitText: string | undefined | null): TierCategory {
  const name = (label ?? "").toLowerCase();
  if (name.includes("ultra")) return "ultra";
  if (name.includes("pro")) return "pro";
  if (/按号|账号|team/.test(name)) return "account";
  if (/积分|point/i.test(unitText ?? "")) return "points";
  return "flat";
}

export function tierCategoryLabel(category: TierCategory, locale: Locale = defaultLocale): string {
  switch (category) {
    case "ultra": return "Ultra";
    case "pro": return "Pro";
    case "flat": return translate(locale, "统一价", "Flat rate");
    case "points": return translate(locale, "积分", "Points");
    case "account": return translate(locale, "按账号", "Per account");
  }
}

export function billStatus(status: "pending" | "verified" | "paid", locale: Locale = defaultLocale) {
  const labels = { pending: ["待核", "Pending"], verified: ["已核", "Verified"], paid: ["已付", "Paid"] } as const;
  return labels[status][locale === "en" ? 1 : 0];
}

// Only exact, built-in copy is localized. Never translate or rewrite arbitrary database text.
const english = new Map<string, string>([
  ["跑付平台", "Paofu"], ["全模型", "All models"], ["演示模型目录", "Demo model directory"],
  ["请核对套餐与接口格式。", "Check the plan and API format."],
  ["仅供本地流程演示", "For local testing only"],
  ["本地演示环境，报价、库存与账单均为示例，请勿填写真实收款资料。", "Local demo. Rates, inventory and bills are examples. Do not enter real payout details."],
  ["绿洲计算 · 本期新增可领席位", "绿洲计算 · New seats available"],
  ["演示号池已补充，结算价格保持不变。", "Demo seats have been restocked. Rates remain unchanged."],
  ["从报价、模型到套餐信息，先把每台内容看清楚。确认适配后，再联系沟通合作。", "Compare rates, models and plan requirements before contacting a platform."],
  ["我们长期收量，不是短期活动。多台号台同步收量，Coding / 蒸馏多种类型可选，报价透明。24H 随时结算，回款及时。量大支持长期稳定合作。后续持续增加号台，扩大收量规模。有号就上，有量就收。", "We work with partners on an ongoing basis. Compare published rates for coding and distillation across platforms. Settlement is available around the clock. Contact us about larger volumes or long-term partnerships."],
]);
export function displayContent(text: string, locale: Locale = defaultLocale): string {
  return locale === "en" ? english.get(text) ?? text : text;
}

export function localizeEvent(event: MarketEvent, locale: Locale = defaultLocale): MarketEvent {
  if (locale === "zh-CN") return event;
  if (event.kind === "notice" || event.before == null || event.after == null) {
    return { ...event, title: displayContent(event.title, locale), body: displayContent(event.body, locale) };
  }
  const unit = displayUnit(event.unit, locale);
  const suffix = unit ? `/${unit}` : "";
  const label = displayTier(event.label, locale);
  return { ...event, unit, label,
    title: `${event.stationName} · ${label} rate change`,
    body: `The rate changed from ¥${event.before}${suffix} to ¥${event.after}${suffix}.`,
  };
}
