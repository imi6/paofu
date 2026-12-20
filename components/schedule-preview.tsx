"use client";

import { useI18n } from "@/components/i18n";
import { StationMark } from "@/components/station-mark";
import { price } from "@/lib/catalog";
import { displayTier, displayUnit, i18n, type Locale } from "@/lib/i18n";

interface SchedulePreviewProps {
  locale?: Locale;
  items: {
    id: string;
    stationId?: string;
    stationName: string;
    label: string;
    unitText: string;
    currentAmount?: string | null;
    amount: string;
    effectiveDate: string;
  }[];
}

export function SchedulePreview({ items, locale: override }: SchedulePreviewProps) {
  const context = useI18n();
  const { locale, t } = override ? i18n(override) : context;
  if (!items.length) return null;

  const tomorrow = new Date(Date.now() + (8 + 24) * 3_600_000).toISOString().slice(0, 10);
  return (
    <ul aria-label={t("价格预告", "Price previews")} style={{ listStyle: "none", padding: 0, margin: 0, lineHeight: 1.7, overflowWrap: "anywhere" }}>
      {items.map(({ id, stationId, stationName, label, unitText, currentAmount, amount, effectiveDate }) => (
        <li key={id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 6px" }}>
          <StationMark stationId={stationId} name={stationName} size={20} />
          <strong>{stationName} · {displayTier(label, locale)}</strong>{t("：", ": ")}
          <span>
            {currentAmount && <>{t("今日", "Today")} ¥{price(currentAmount, locale)} → </>}
            {effectiveDate === tomorrow ? t("明日", "Tomorrow") : t("预告价", "Preview")} <strong>¥{price(amount, locale)}</strong> / {displayUnit(unitText, locale)}
            <time dateTime={`${effectiveDate}T00:00:00+08:00`}>
              {t(`（${effectiveDate} 00:00 生效，北京时间）`, ` (effective ${effectiveDate} 00:00 Beijing time)`)}
            </time>
          </span>
        </li>
      ))}
    </ul>
  );
}
