import { requireAdminPage } from "@/lib/admin-access";
import { getApiHubCredentialsSummary } from "@/lib/admin-apihub-credentials";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { ApiHubQuery } from "./query-form";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function ApiHubKnifePage() {
  await requireAdminPage();
  const [adminPath, credentials] = await Promise.all([getRequestAdminPath(), getApiHubCredentialsSummary()]);
  const { t } = await getI18n();
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("APIHub 未结算刀数", "APIHub unsettled knife USD")}</h1>
            <p className={styles.muted}>
              {t("针对 APIHub 供应商账号的只读查询。账号密码可加密保存在本站数据库，之后可直接查询。", "A read-only lookup for APIHub suppliers. Credentials can be encrypted in this site’s database for future queries.")}
            </p>
          </div>
          <span className={styles.statusPillOk}>{t("实时只读", "Live read-only")}</span>
        </div>
        <section className={styles.card}>
          <ApiHubQuery endpoint={`${adminPath}/apihub/query`} initialCredentials={credentials} />
        </section>
        <p className={styles.muted}>
          {t("口径：APIHub 供应商账号「对下结账（给子供应商）」中的全部下游账单，未结算 = max(0, 总供应刀数 − 已结算刀数)。金额保留 2–4 位小数；查询失败不会以 0 代替结果。", "Scope: all downstream bills in the supplier’s APIHub “Settle downstream (to sub-suppliers)” view; unsettled = max(0, total supplied − settled). Amounts show 2–4 decimal places; a failed query is never reported as zero.")}
        </p>
      </div>
    </main>
  );
}
