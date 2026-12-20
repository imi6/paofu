import { SiteIcon } from "@/components/icon-provider";
import { translate, type Locale } from "@/lib/i18n";
import { formatUnits } from "@/lib/usage-math";
import type { Segment } from "@/lib/usage-types";
import { segmentReason } from "./statement";
import styles from "./bills.module.css";

const timeOptions: Intl.DateTimeFormatOptions = {
  timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "medium", hourCycle: "h23",
};
const times = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", timeOptions),
  en: new Intl.DateTimeFormat("en", timeOptions),
};

export function ReadingTime({ at, locale }: { at: number; locale: Locale }) {
  const iso = new Date(at).toISOString();
  return <time dateTime={iso} title={iso}>{times[locale].format(at)}</time>;
}

interface SegmentDetailsProps {
  segments: Segment[];
  unit: string;
  locale: Locale;
  heading?: string;
}

export function SegmentDetails({ segments, unit, locale, heading }: SegmentDetailsProps) {
  const t = translate.bind(null, locale);
  return (
    <details className={styles.segments}>
      <summary>
        <SiteIcon iconKey="chevronDown" size={14} className="pf-disclosure" />
        {heading && `${heading} · `}{t("分段明细", "Usage breakdown")} ({segments.length}) · {t("北京时间", "Beijing time")}
      </summary>
      {segments.length ? (
        <div className={styles.scroll}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("开始时间", "Start time")}</th>
                <th scope="col">{t("结束时间", "End time")}</th>
                <th scope="col">{t("累计读数", "Counter readings")} ({unit})</th>
                <th scope="col">{t("增量", "Increment")} ({unit})</th>
                <th scope="col">{t("单价", "Unit price")} (¥/{unit})</th>
                <th scope="col">{t("原因", "Reason")}</th>
              </tr>
            </thead>
            <tbody>
              {segments.map((segment, index) => (
                <tr key={index}>
                  <td><ReadingTime at={segment.startMs} locale={locale} /></td>
                  <td><ReadingTime at={segment.endMs} locale={locale} /></td>
                  <td>{formatUnits(segment.fromUnits)} → {formatUnits(segment.toUnits)}</td>
                  <td>{formatUnits(segment.toUnits - segment.fromUnits)}</td>
                  <td>{segment.amount}</td>
                  <td>{segmentReason(segment.reason, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{t("暂无分段记录。", "No segments yet.")}</p>}
    </details>
  );
}
