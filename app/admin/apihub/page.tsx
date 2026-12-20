import { requireAdminPage } from "@/lib/admin-access";
import { getI18n } from "@/lib/i18n-server";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { ApiHubQuery } from "./query-form";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function ApiHubKnifePage() {
  await requireAdminPage();
  const { t } = await getI18n();
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("APIHub 未结算刀数", "APIHub unsettled knife USD")}</h1>
            <p className={styles.muted}>
              {t("针对 APIHub 的供应商财务只读查询。输入 APIHub 账号密码，直接获取该台子的未结算刀数。", "A read-only finance lookup for APIHub suppliers. Enter the APIHub username and password to retrieve the unsettled knife USD directly.")}
            </p>
          </div>
          <span className={styles.statusPillOk}>{t("实时只读", "Live read-only")}</span>
        </div>
        <section className={styles.card}>
          <ApiHubQuery />
        </section>
        <p className={styles.muted}>
          {t("口径：APIHub 供应商账号「我的账单」中全部非展开明细，未结算 = max(0, 总供应刀数 − 已结算刀数)。金额保留 2–4 位小数；查询失败不会以 0 代替结果。", "Scope: all non-expanded entries in the supplier’s APIHub “My bills”; unsettled = max(0, total supplied − settled). Amounts show 2–4 decimal places; a failed query is never reported as zero.")}
        </p>
      </div>
    </main>
  );
}
