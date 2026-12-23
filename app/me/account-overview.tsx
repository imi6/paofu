import Link from "next/link";
import { billTime } from "@/lib/billing";
import { bindingProviderOf } from "@/lib/binding-types";
import { getSnapshots } from "@/lib/external-snapshots";
import type { ExternalSummary } from "@/lib/external-summary";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { memberBindings } from "@/lib/station-bindings";
import styles from "./account-overview.module.css";

const platforms = [
  { provider: "apihub", name: "APIHub" },
  { provider: "bykey", name: "ByKey" },
  { provider: "119", name: "119" },
] as const satisfies readonly { provider: ExternalSummary["provider"]; name: string }[];

export async function AccountOverview({ memberId, english }: { memberId: string; english: boolean }) {
  const t = (zh: string, en: string) => english ? en : zh;
  const [snapshots, bindings] = await Promise.all([
    getSnapshots(memberId).catch(() => null),
    memberBindings(memberId).catch(() => null),
  ]);

  function platformHref(provider: ExternalSummary["provider"]) {
    const bound = bindings?.find(item => item.status === "approved" && bindingProviderOf(item) === provider);
    return bound ? `/bills?station=${encodeURIComponent(bound.stationId)}` : "/claim";
  }

  return (
    <div className={styles.overview}>
      <section className={styles.card}>
        <div className={styles.heading}>
          <h2>{t("账号绑定", "Account linking")}</h2>
          <Link href="/unsettled">{t("账号绑定", "Link accounts")}</Link>
        </div>
        <p className={styles.note}>{t("绑定并验证各平台账号，供后续查询与结算使用。", "Link and verify accounts on each platform for later lookups and settlement.")}</p>
        {snapshots === null ? (
          <p className={styles.error}>{t("暂时无法读取上次查询结果。", "Previous results are temporarily unavailable.")}</p>
        ) : platforms.map(({ provider, name: label }) => {
          const name = provider === "bykey" ? t("量序云", "Liangxu") : provider === "119" ? t("119平台", "119 platform") : label;
          const snapshot = snapshots.find(item => item.provider === provider);
          const action = snapshot ? t("查看详情", "View details") : t("去查询", "Check now");
          return (
            <article key={provider} className={styles.platform}>
              <div>
                <h3>{name} {snapshot && <span>{snapshot.masked}</span>}</h3>
                {snapshot ? (
                  <time dateTime={snapshot.fetchedAt}>
                    {t("北京时间", "Beijing time")} {billTime(snapshot.fetchedAt, english ? "en" : "zh-CN")}
                  </time>
                ) : <span>{t("暂无查询记录", "No previous check")}</span>}
              </div>
              {snapshot && <div>
                {t("上次未结算", "Last unsettled balance")}
                <strong>{formatKnifeUsd(snapshot.unsettledUsd)}</strong>
              </div>}
              <Link href={platformHref(provider)} aria-label={`${name} · ${action}`}>{action}</Link>
            </article>
          );
        })}
      </section>
    </div>
  );
}
