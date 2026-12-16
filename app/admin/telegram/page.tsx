import { redirect } from "next/navigation";
import { hasAdminSession } from "@/lib/auth";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { commandsEn } from "@/lib/telegram-config.cjs";
import { getTelegramStatus } from "@/lib/telegram-ops";
import { notificationsConfigured } from "@/lib/telegram-notifications";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import telegram from "./telegram.module.css";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function TelegramPage() {
  const authorized = await hasAdminSession();
  const adminPath = await getRequestAdminPath();
  if (!authorized) redirect(adminPath + "/login");

  const { locale, t } = await getI18n();
  const status = await getTelegramStatus();
  const { username, secretReady, webhookUrl, lastUpdateAt, lastLoginAt } = status;
  const commands: typeof commandsEn = locale === "en" ? commandsEn : status.commands;
  const missing = [
    !username && t("机器人用户名", "bot username"),
    !secretReady && t("回调验证配置", "webhook verification settings"),
    !webhookUrl && t("站点公网 HTTPS 地址", "public HTTPS site URL"),
  ].filter(Boolean);
  const unconfigured = t("未配置", "Not configured");
  const state = !username && !secretReady && !webhookUrl ? unconfigured
    : missing.length ? t("部分配置", "Partially configured")
    : lastUpdateAt ? t("已收到回调", "Webhook received") : t("已配置待回调", "Configured, awaiting webhook");
  const metrics = [
    [t("去重处理", "Unique updates"), status.processed],
    [t("重复回调", "Duplicate updates"), status.duplicates],
    [t("已忽略", "Ignored"), status.ignored],
    [t("登录确认", "Sign-ins confirmed"), status.confirmed],
    [t("拒绝登录", "Sign-ins denied"), status.denied],
    [t("成功登录", "Successful sign-ins"), status.logins],
  ] as const;

  function eventTime(value: string | null) {
    if (!value) return t("暂无记录", "No records yet");
    return (
      <time dateTime={value}>
        {new Date(value).toLocaleString(locale, { timeZone: "Asia/Shanghai", hour12: false })}
      </time>
    );
  }

  return (
    <main className={styles.page}>
      <div className={`${styles.shell} ${telegram.shell}`}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("Telegram 机器人", "Telegram bot")}</h1>
            <p className={styles.muted}>{t("这里只显示本地配置与历史记录，收到过回调不代表机器人当前在线。", "This page shows local settings and past activity only. A previous webhook does not mean the bot is online now.")}</p>
          </div>
          <a className={styles.buttonSecondary} href={adminPath + "/telegram"}>{t("刷新数据", "Refresh data")}</a>
        </div>

        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{t("配置状态", "Configuration status")}</h2>
            <span className={styles.countPill}>{state}</span>
          </div>
          <dl className={telegram.config}>
            <div><dt>{t("机器人用户名", "Bot username")}</dt><dd>{username ? `@${username.replace(/^@/, "")}` : unconfigured}</dd></div>
            <div><dt>{t("回调验证", "Webhook verification")}</dt><dd>{secretReady ? t("已配置", "Configured") : unconfigured}</dd></div>
            <div><dt>{t("期望回调地址", "Expected webhook URL")}</dt><dd><code>{webhookUrl ?? t("无法生成，请检查站点地址", "Cannot generate URL. Check the site address.")}</code></dd></div>
          </dl>
          <p><strong>{t("自动键盘与订阅通知：", "Automatic keyboard & alerts: ")}</strong>{notificationsConfigured() ? t("已配置，待实际投递验证", "Configured, delivery not verified") : t("未启用，请检查 TELEGRAM_NOTIFY_TOKEN", "Disabled. Check TELEGRAM_NOTIFY_TOKEN")}</p>
          <p className={styles.muted}>
            {missing.length ? t(`请在服务端补齐${missing.join("、")}，再按下方步骤接入。`, `Configure the following on the server before proceeding: ${missing.join(", ")}. Then follow the steps below.`)
              : lastUpdateAt ? t("如需核对实际回调地址，请在服务端执行下方状态查询命令。", "To verify the actual webhook URL, run the status command below on the server.")
              : t("完成接入后，向机器人发送一条命令，再刷新本页查看是否收到合法回调。", "After setup, send the bot a command and refresh this page to check for a valid webhook.")}
          </p>
          <p className={styles.muted}>{t("发送令牌用于自动显示底部键盘和投递会员主动开启的审核、账单通知。未配置时可发 /keyboard 手动调出键盘。", "The sender token enables automatic shortcuts and opt-in alerts for reviews and bills. Without it, use /keyboard to show shortcuts.")}</p>
        </section>

        <section className={styles.card}>
          <h2>{t("近 24 小时统计", "Last 24 hours")}</h2>
          <dl className={telegram.metrics}>
            {metrics.map(([label, count]) => (
              <div key={label}><dt>{label}</dt><dd>{count.toLocaleString(locale)}</dd></div>
            ))}
          </dl>
          <p className={styles.muted}>{t(
            "去重处理包含已忽略的更新。确认仅代表点击了确认按钮，完成网页验证才算成功登录。以下时间为北京时间，不限于近 24 小时。",
            "Unique updates include ignored updates. A confirmation only means the user tapped Confirm. A successful sign-in requires verification on the website. The times below are in Beijing time and may be more than 24 hours ago.",
          )}</p>
          <dl className={telegram.times}>
            <div><dt>{t("最近一次合法回调", "Last valid webhook")}</dt><dd>{eventTime(lastUpdateAt)}</dd></div>
            <div><dt>{t("最近成功登录", "Last successful sign-in")}</dt><dd>{eventTime(lastLoginAt)}</dd></div>
          </dl>
        </section>

        <div className={`${styles.grid} ${telegram.guide}`}>
          <section className={styles.card}>
            <h2>{t("机器人命令", "Bot commands")}</h2>
            {commands.length ? (
              <dl className={telegram.commands}>
                {commands.map(({ command, description }) => (
                  <div key={command}>
                    <dt><code>/{command.replace(/^\//, "")}</code></dt>
                    <dd>{description}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className={styles.muted}>{t("暂无命令。", "No commands available.")}</p>}
          </section>
          <section className={styles.card}>
            <h2>{t("接入步骤", "Setup instructions")}</h2>
            <ol className={telegram.steps}>
              <li>{t(
                "配置 TELEGRAM_PUBLIC_URL、TELEGRAM_BOT_USERNAME 和 TELEGRAM_WEBHOOK_SECRET，重启网站。回调须能通过公网 HTTPS 访问。",
                "Set TELEGRAM_PUBLIC_URL, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET, then restart the site. The webhook must be publicly accessible over HTTPS.",
              )}</li>
              <li>{t("在项目目录离线核对站点、用户名和私聊菜单。", "From the project directory, check the site URL, bot username and private chat menu offline.")}<code>npm run bot -- plan</code></li>
              <li>{t(
                "在运维终端临时设置 TELEGRAM_BOT_TOKEN。确认后执行以下命令，替换该机器人的回调和私聊命令。",
                "Temporarily set TELEGRAM_BOT_TOKEN in the server terminal. After reviewing the plan, run the following command to replace the bot's webhook and private chat commands.",
              )}<code>npm run bot -- setup --apply</code></li>
              <li>{t("只读核对实际配置。私聊发送 /start 并尝试从网页登录，再刷新此页。", "Check the live configuration in read-only mode. Send /start in a private chat, try signing in on the website, then refresh this page.")}<code>npm run bot -- status</code></li>
            </ol>
          </section>
        </div>
      </div>
    </main>
  );
}
