import type { Locale } from "./i18n";
import type { PricePoint } from "./portal-types";

const formatters = {
  "zh-CN": new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 }),
  en: new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 4 }),
};

export function formatPrice(value: number, locale: Locale): string {
  return formatters[locale].format(value);
}

/** Compare only consecutive Beijing calendar dates, in quote units of 0.0001 yuan. */
export function dayChange(points: PricePoint[], index: number): number | null {
  const current = points[index];
  const previous = points[index - 1];
  if (current?.amount == null || previous?.amount == null ||
      !Number.isFinite(current.amount) || !Number.isFinite(previous.amount) ||
      Date.parse(current.date) - Date.parse(previous.date) !== 86_400_000) return null;
  return (Math.round(current.amount * 10_000) - Math.round(previous.amount * 10_000)) / 10_000;
}
