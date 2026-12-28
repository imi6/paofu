import { requireAdminPage } from "@/lib/admin-access";
import { getAdminSupplierAccountSnapshot, listAdminSupplierAccounts } from "@/lib/admin-supplier-snapshots";
import { formatKnifeUsd } from "@/lib/knife-usd";
import { getI18n } from "@/lib/i18n-server";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import { SettingsSubmitButton } from "../settings/submit-button";
import styles from "../admin.module.css";
import { syncHotkeyAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

const beijing = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export default async function HotkeyAdminPage({ searchParams }: { searchParams: Promise<{ sync?: string }> }) {
  await requireAdminPage();
  const [{ t }, params] = await Promise.all([getI18n(), searchParams]);
  const accounts = await listAdminSupplierAccounts("hotkey").catch(() => []);
  const rows = await Promise.all(accounts.map(async account => {
    const snapshot = await getAdminSupplierAccountSnapshot("hotkey", account.accountHash).catch(() => null);
    return { ...account, snapshot: snapshot && "todayUsd" in snapshot ? snapshot : null };
  }));

  return (
    <div className={styles.shell}>
      <AdminNavigation />
      <main className={styles.main}>
        <header className={styles.header}>
          <div>
            <h1>{t("Hotkey 账号监控", "Hotkey account monitoring")}</h1>
            <p className={styles.muted}>
              {t("显示后台已导入并正在定时拉取的 Hotkey 子账号跑量；每 5 分钟自动同步一次。", "Shows imported Hotkey subaccounts and their usage; synced automatically every five minutes.")}
            </p>
          </div>
          <AdminActionForm action={syncHotkeyAction}>
            <SettingsSubmitButton pendingLabel={t("同步中…", "Syncing…")}>
              {t("立即同步", "Sync now")}
            </SettingsSubmitButton>
          </AdminActionForm>
        </header>
        {params.sync === "synced" && <p role="status">{t("Hotkey 账号数据已同步。", "Hotkey account data synced.")}</p>}
        {params.sync && params.sync !== "synced" && <p role="status">{t("当前没有可立即同步的数据或同步正在进行。", "No data is ready to sync now, or a sync is already running.")}</p>}
        {rows.length === 0 ? (
          <p>{t("暂无 Hotkey 账号。请先在「号池管理」导入账号并选择 Hotkey 平台。", "No Hotkey accounts yet. Import accounts in Inventory and select the Hotkey platform.")}</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t("账号", "Account")}</th>
                  <th scope="col">{t("总跑量", "Total")}</th>
                  <th scope="col">{t("今日", "Today")}</th>
                  <th scope="col">{t("昨日", "Yesterday")}</th>
                  <th scope="col">{t("近 14 天", "Last 14 days")}</th>
                  <th scope="col">{t("日均", "Daily average")}</th>
                  <th scope="col">{t("更新时间", "Updated")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.accountHash}>
                    <td><bdi>{row.username}</bdi></td>
                    <td>{row.snapshot ? formatKnifeUsd(row.snapshot.totalUsd) : "—"}</td>
                    <td>{row.snapshot ? formatKnifeUsd(row.snapshot.todayUsd) : "—"}</td>
                    <td>{row.snapshot ? formatKnifeUsd(row.snapshot.yesterdayUsd) : "—"}</td>
                    <td>{row.snapshot ? formatKnifeUsd(row.snapshot.range14dUsd) : "—"}</td>
                    <td>{row.snapshot ? formatKnifeUsd(row.snapshot.dailyAvgUsd) : "—"}</td>
                    <td><time dateTime={row.fetchedAt}>{beijing.format(new Date(row.fetchedAt))}</time></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
