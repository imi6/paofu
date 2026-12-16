import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getSecurityEvents, recentLimit, retentionDays, type SecurityEvent } from "@/lib/security-events";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

const labels: Record<SecurityEvent, [string, string]> = {
  "admin.ok": ["管理员登录成功", "Admin signed in"],
  "admin.reject": ["管理员登录失败", "Admin sign-in failed"],
  "admin.locked": ["管理员登录已锁定", "Admin sign-in locked"],
  "admin.logout": ["管理员退出登录", "Admin signed out"],
  "cf.reject": ["人机验证失败", "Bot check failed"],
  "member.ok": ["会员登录成功", "Member signed in"],
  "member.reject": ["会员登录失败", "Member sign-in failed"],
  "member.logout": ["会员退出登录", "Member signed out"],
  "mfa.enabled": ["已启用双重验证", "Two-factor authentication enabled"],
  "mfa.disabled": ["已关闭双重验证", "Two-factor authentication disabled"],
  "mfa.recovery": ["已使用恢复码", "Recovery code used"],
  "mfa.reject": ["双重验证失败", "Two-factor check failed"],
  "mfa.ok": ["双重验证成功", "Two-factor check passed"],
  "member.export": ["会员导出账单", "Member exported bills"],
  "admin.export": ["管理员导出会员表", "Admin exported members"],
};

export default async function SecurityPage() {
  if (!(await hasAdminSession())) redirect((await getRequestAdminPath()) + "/login");
  const { locale, t } = await getI18n();
  const { counts, recent } = await getSecurityEvents();
  const total = counts.reduce((sum, row) => sum + row.count, 0);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("安全事件", "Security events")}</h1>
            <p className={styles.muted}>{t(
              `显示近 ${retentionDays} 天内最新的 ${recentLimit} 条记录。时间为北京时间，主体 ID 已脱敏。`,
              `Showing up to ${recentLimit} events from the past ${retentionDays} days. Times are in Beijing time (UTC+8). Subject IDs are masked.`,
            )}</p>
          </div>
        </div>
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{t("过去 24 小时", "Last 24 hours")}</h2>
            <span className={styles.countPill}>{t(`共 ${total} 条`, `Total: ${total}`)}</span>
          </div>
          <div className={styles.nav}>
            {counts.map(({ event, count }) => (
              <span key={event} className={styles.countPill}>{t(...labels[event])} · {count}</span>
            ))}
          </div>
        </section>
        <section className={styles.card}>
          <h2>{t("最近事件", "Recent events")}</h2>
          {recent.length === 0 && <p className={styles.muted}>{t("尚无安全事件。", "No security events yet.")}</p>}
          {recent.map(({ id, event, subject, createdAt }) => (
            <article key={id} className={styles.changeRow}>
              <time dateTime={new Date(createdAt).toISOString()}>{dateFormat.format(createdAt)}</time>
              <strong>{t(...labels[event])}</strong>
              <code>{subject ? `ID: ${subject}` : "—"}</code>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
