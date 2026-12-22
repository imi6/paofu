import { requireAdminPage } from "@/lib/admin-access";
import { listHoneypots } from "@/lib/honeypot";
import { getI18n } from "@/lib/i18n-server";
import { getSecurityEvents, recentLimit, retentionDays, type SecurityEvent } from "@/lib/security-events";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import { clearSecurityEventsAction, unbanIpAction, unbanMemberAction } from "./actions";
import styles from "../admin.module.css";
import local from "./security.module.css";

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

interface SecurityPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SecurityPage({ searchParams }: SecurityPageProps) {
  await requireAdminPage();
  const { locale, t } = await getI18n();
  const [{ counts, recent }, { hits, bans, memberBans }, params] = await Promise.all([
    getSecurityEvents(), listHoneypots(), searchParams,
  ]);
  const total = counts.reduce((sum, row) => sum + row.count, 0);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const timestamp = (value: number) => <time dateTime={new Date(value).toISOString()}>{dateFormat.format(value)}</time>;
  const slackLabels = {
    "": t("待发送", "Pending"), skipped: t("已跳过", "Skipped"),
    ok: t("已发送", "Sent"), fail: t("发送失败", "Failed"),
  };
  const unbanForm = (kind: "ip" | "member", value: string) => (
    <AdminActionForm action={kind === "ip" ? unbanIpAction : unbanMemberAction} scrollOnRedirect>
      <input type="hidden" name={kind === "ip" ? "ip" : "memberId"} value={value} />
      <ConfirmSubmitButton className={styles.smallButton} confirmMessage={kind === "ip"
        ? t(`确认解除 IP ${value} 的封禁？`, `Lift the ban on IP ${value}?`)
        : t(`确认解除会员 ${value} 的封禁？`, `Lift the ban on member ${value}?`)}>
        {t("解除", "Unban")}
      </ConfirmSubmitButton>
    </AdminActionForm>
  );

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("安全事件", "Security events")}</h1>
            <p className={styles.muted}>{t(
              `显示近 ${retentionDays} 天内最新的 ${recentLimit} 条安全事件。时间为北京时间，安全事件的主体 ID 已脱敏。`,
              `Showing up to ${recentLimit} security events from the past ${retentionDays} days. Times are in Beijing time (UTC+8). Subject IDs in the event log are masked.`,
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
        <section id="honeypot-bans" className={`${styles.card} ${local.section}`}>
          <h2>{t("蜜罐与封禁", "Honeypot & bans")}</h2>
          {params.unbanError === "1" ? (
            <p role="alert" className={styles.error}>{t("解除封禁失败，请刷新后重试。", "Could not lift the ban. Refresh and try again.")}</p>
          ) : (params.unbanned === "ip" || params.unbanned === "member") && (
            <p role="status" className={styles.notice}>{params.unbanned === "ip"
              ? t("已解除 IP 封禁。", "IP ban lifted.") : t("已解除会员封禁。", "Member ban lifted.")}</p>
          )}

          <h3 id="ip-bans">{t("生效中的 IP 封禁", "Active IP bans")}</h3>
          {bans.length === 0 ? <p className={styles.muted}>{t("暂无生效中的 IP 封禁。", "No active IP bans.")}</p> : (
            <div className={`${styles.tableWrap} ${local.records}`}>
              <table className={styles.table} aria-labelledby="ip-bans">
                <thead><tr>
                  <th>IP</th><th>{t("次数", "Hits")}</th><th>{t("到期时间", "Expires")}</th><th>{t("操作", "Action")}</th>
                </tr></thead>
                <tbody>
                  {bans.map(({ ip, hits, expiresAt }) => (
                    <tr key={ip}>
                      <td><code>{ip}</code></td><td>{hits}</td><td>{timestamp(expiresAt)}</td>
                      <td>{unbanForm("ip", ip)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 id="member-bans">{t("生效中的会员封禁", "Active member bans")}</h3>
          {memberBans.length === 0 ? <p className={styles.muted}>{t("暂无生效中的会员封禁。", "No active member bans.")}</p> : (
            <div className={`${styles.tableWrap} ${local.records}`}>
              <table className={styles.table} aria-labelledby="member-bans">
                <thead><tr>
                  <th>{t("会员 ID", "Member ID")}</th><th>{t("到期时间", "Expires")}</th><th>{t("操作", "Action")}</th>
                </tr></thead>
                <tbody>
                  {memberBans.map(({ memberId, expiresAt }) => (
                    <tr key={memberId}>
                      <td><code>{memberId}</code></td><td>{timestamp(expiresAt)}</td>
                      <td>{unbanForm("member", memberId)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 id="honeypot-hits">{t("最近蜜罐命中", "Recent honeypot hits")}</h3>
          {hits.length === 0 ? <p className={styles.muted}>{t("暂无蜜罐命中。", "No honeypot hits yet.")}</p> : (
            <div className={`${styles.tableWrap} ${local.records}`}>
              <table className={`${styles.table} ${local.hits}`} aria-labelledby="honeypot-hits">
                <thead><tr>
                  <th>{t("时间（北京）", "Time (Beijing)")}</th><th>IP</th><th>{t("网络", "Network")}</th>
                  <th>{t("方法与路径", "Method & path")}</th><th>{t("国家", "Country")}</th>
                  <th>{t("会员 ID", "Member ID")}</th><th>{t("Slack 状态", "Slack status")}</th>
                </tr></thead>
                <tbody>
                  {hits.map((hit) => (
                    <tr key={hit.id}>
                      <td>{timestamp(hit.createdAt)}</td>
                      <td><code>{hit.ip === "unknown" ? t("未知", "Unknown") : hit.ip}</code></td>
                      <td><code>{hit.network === "unknown" ? "—" : hit.network}</code></td>
                      <td className={local.request}>
                        <code>{hit.method} {hit.path}</code>
                        {hit.userAgent && <small>UA: {hit.userAgent}</small>}
                      </td>
                      <td>{hit.country || "—"}</td><td><code>{hit.memberId || "—"}</code></td>
                      <td>{slackLabels[hit.slack] ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className={styles.card}>
          <h2>{t("最近事件", "Recent events")}</h2>
          {recent.length === 0 && <p className={styles.muted}>{t("尚无安全事件。", "No security events yet.")}</p>}
          {recent.map(({ id, event, subject, createdAt }) => (
            <article key={id} className={styles.changeRow}>
              {timestamp(createdAt)}
              <strong>{t(...labels[event])}</strong>
              <code>{subject ? `ID: ${subject}` : "—"}</code>
            </article>
          ))}
        </section>
        <section id="clear-history" className={`${styles.card} ${local.section}`}>
          <h2>{t("清理历史安全事件", "Clear security event history")}</h2>
          {params.cleared === "security" ? (
            <p role="status" className={styles.notice}>{t("已清理历史安全事件。", "Security event history cleared.")}</p>
          ) : params.clearError === "security" && (
            <p role="alert" className={styles.error}>{t(
              "清理失败：管理员双重验证未通过。请确认已配置管理员 2FA，并输入当前未使用过的 6 位动态码。",
              "Could not clear history: admin two-factor verification failed. Make sure admin 2FA is configured and enter a current, unused 6-digit code.",
            )}</p>
          )}
          <p className={styles.muted}>{t(
            "清理将删除全部安全事件记录（含过去 24 小时统计与最近事件），并写入一条清理审计记录；不会清除当前生效的 IP/会员封禁，也不会清除最近蜜罐命中记录。需要管理员双重验证。",
            "Clearing removes all security event records, including the 24-hour totals and recent events, and writes one cleanup audit entry. Active IP/member bans and recent honeypot hits are not removed. Admin two-factor verification is required.",
          )}</p>
          <AdminActionForm action={clearSecurityEventsAction} scrollOnRedirect>
            <div className={styles.field}>
              <label htmlFor="clear-security-code">{t("6 位验证器动态码", "6-digit authenticator code")}</label>
              <input className={styles.input} id="clear-security-code" name="code" inputMode="numeric"
                pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required />
            </div>
            <div className={styles.actions}>
              <ConfirmSubmitButton className={styles.buttonDanger} confirmMessage={t(
                "确认清理全部历史安全事件？此操作不可撤销，不会清除当前生效的封禁与蜜罐命中记录。",
                "Clear all security event history? This cannot be undone. Active bans and honeypot hits are not removed.",
              )}>
                {t("清理历史记录", "Clear history")}
              </ConfirmSubmitButton>
            </div>
          </AdminActionForm>
        </section>
      </div>
    </main>
  );
}
