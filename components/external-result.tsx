import type { ExternalProvider, ExternalSummary } from "@/lib/external-summary";
import { formatKnifeUsd } from "@/lib/knife-usd";
import styles from "./external-result.module.css";

const beijing = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function ExternalResult({ provider, summary, english, pending, error, warning, previous }: {
  provider: ExternalProvider;
  summary: ExternalSummary | null;
  english: boolean;
  pending: boolean;
  error?: string;
  warning?: string;
  previous: boolean;
}) {
  const t = (zh: string, en: string) => english ? en : zh;
  const data = summary?.provider === provider ? summary : null;
  const platform = provider === "apihub" ? "APIHub"
    : provider === "bykey" ? t("量序云", "Liangxu")
      : provider === "g1" ? t("G1平台", "G1 platform")
        : provider === "kangaroo" ? t("袋鼠总供货商", "Kangaroo supplier")
          : provider === "supper" ? t("Supper 总供应商", "Supper supplier")
            : provider === "tmd" ? t("TMD 总供应商", "TMD supplier")
              : provider === "nonoapi" ? t("NonoAPI 总供应商", "NonoAPI supplier") : t("119平台", "119 platform");
  const scope = provider === "apihub"
    ? t("全部号台合计，不重复计算展开明细", "All platforms combined, excluding expanded detail rows")
    : provider === "bykey"
      ? t("全产品有效账单", "Valid bills across all products")
      : provider === "g1"
        ? t("G1 供应商账号消耗汇总", "G1 supplier account usage summary")
        : provider === "kangaroo"
          ? t("袋鼠总供货商账号结算汇总", "Kangaroo supplier account settlement summary")
          : provider === "supper"
            ? t("Supper 总供应商账号用量汇总", "Supper supplier account usage summary")
            : provider === "tmd"
              ? t("TMD 总供应商账号用量汇总", "TMD supplier account usage summary")
              : provider === "nonoapi"
                ? t("NonoAPI 总供应商账号消耗汇总", "NonoAPI supplier account usage summary")
              : t("119 供应商子账号账单汇总", "119 supplier sub-account bills");
  const stale = data && (previous || pending || !!error);

  return (
    <section className={styles.card} lang={english ? "en" : "zh-CN"} aria-label={`${platform} ${t("账单汇总", "billing summary")}`}>
      <div className={styles.row}>
        <strong>{platform}</strong>
        {data && <div>{t("账号", "Account")} <bdi>{data.masked}</bdi></div>}
      </div>
      <div>{scope}</div>
      <div role="status" aria-atomic="true">
        {pending ? t("更新中…", "Updating…") : error ? (
          <div className={styles.error}>{t("查询失败：", "Query failed: ")}{error}</div>
        ) : !data ? t("尚未查询", "Not queried yet") : null}
        {stale && <div className={styles.notice}>
          {pending || error ? t("以下为上次成功记录，并非本次查询结果。", "Showing the last successful result, not the current query.")
            : t("上次成功查询 · 非实时金额", "Last successful lookup · Not live")}
        </div>}
        {!pending && warning && <div className={styles.notice}>{warning}</div>}
        {data && <div className={styles.row}>
          <div>{provider === "g1"
            ? t("G1 账号累计消耗与已结算", "G1 account cumulative usage and settled")
            : provider === "kangaroo"
              ? t("袋鼠总供货商账号结算与未结算", "Kangaroo supplier account settled and unsettled")
              : provider === "supper"
                ? t("Supper 总供应商账号最近 30 天用量", "Supper supplier account last-30-day usage")
                : provider === "tmd"
                  ? t("TMD 总供应商账号最近 30 天用量", "TMD supplier account last-30-day usage")
                  : provider === "nonoapi"
                    ? t("NonoAPI 总供应商账号累计消耗", "NonoAPI supplier account cumulative usage")
                  : data.entryCount === 0 ? t("查询范围内无账目", "No entries in this scope")
              : t(`${data.entryCount} 条账目`, `${data.entryCount} ${data.entryCount === 1 ? "entry" : "entries"}`)}</div>
          <div>{t("更新时间（北京时间）", "Updated (Beijing time)")} <time dateTime={data.fetchedAt}>{beijing.format(new Date(data.fetchedAt))}</time></div>
        </div>}
      </div>
      {data && <dl className={styles.amounts}>
        <div className={styles.primary}>
          <dt>{t("未结算金额", "Unsettled")} (USD)</dt>
          <dd>{formatKnifeUsd(data.unsettledUsd)}</dd>
        </div>
        <div>
          <dt>{t("总额", "Total")}</dt>
          <dd>{formatKnifeUsd(data.totalUsd)}</dd>
        </div>
        <div>
          <dt>{t("已结算", "Settled")}</dt>
          <dd>{formatKnifeUsd(data.settledUsd)}</dd>
        </div>
      </dl>}
    </section>
  );
}
