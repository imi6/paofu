import { redirect } from "next/navigation";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { hasAdminSession } from "../../../lib/auth";
import { getSiteSettings } from "../../../lib/db";
import { getAdminSecuritySummary } from "@/lib/admin-security-settings";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { saveSettingsAction } from "./actions";
import { saveAdminSecurityAction } from "./security-actions";

export const metadata = { robots: { index: false, follow: false } };

interface SettingsPageProps {
  searchParams: Promise<{ error?: string; saved?: string; securityError?: string; securitySaved?: string; securityRequired?: string }>;
}

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  if (!(await hasAdminSession())) redirect((await getRequestAdminPath()) + "/login");
  const { locale, t } = await getI18n();
  const [settings, security, params] = await Promise.all([getSiteSettings(), getAdminSecuritySummary(), searchParams]);

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("站点设置", "Site settings")}</h1>
            <p className={styles.muted}>{t("修改网站介绍、公告和联系入口。", "Edit the site introduction, announcements and contact links.")}</p>
          </div>
        </div>
        {params.error && <p className={styles.error} role="alert">{localizeMessage(params.error, locale)}</p>}
        {params.saved && <p className={styles.notice} role="status">{t("站点设置已保存。", "Site settings saved.")}</p>}

        <section className={styles.card}>
          <form action={saveSettingsAction}>
            <input type="hidden" name="updatedAt" value={settings.updatedAt} />
            <div className={styles.field}>
              <label htmlFor="site-name">{t("站点名称", "Site name")}</label>
              <input className={styles.input} id="site-name" name="siteName" maxLength={40} defaultValue={settings.siteName} required />
            </div>
            <div className={styles.field}>
              <label htmlFor="introduction">{t("首页介绍", "Homepage introduction")}</label>
              <textarea className={styles.textarea} id="introduction" name="introduction" maxLength={300} defaultValue={settings.introduction} />
            </div>
            <div className={styles.field}>
              <label htmlFor="announcement">{t("首页公告", "Homepage announcements")}</label>
              <textarea className={styles.textarea} id="announcement" name="announcement" maxLength={300} defaultValue={settings.announcement} placeholder={t("每行填写一条公告，留空时不显示公告", "Enter one announcement per line. Leave blank to hide announcements.")} />
              <span className={styles.muted}>{t("每行一条，访客可在弹窗中逐条阅读。", "Use one line per announcement. Visitors can read them one at a time in a pop-up.")}</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="cooperation">{t("合作说明", "Partnership details")}</label>
              <textarea className={styles.textarea} id="cooperation" name="cooperationText" maxLength={1000} defaultValue={settings.cooperationText} />
            </div>
            <div className={styles.field}>
              <label htmlFor="channel-url">{t("频道链接", "Channel URL")}</label>
              <input className={styles.input} id="channel-url" name="channelUrl" type="url" maxLength={500} defaultValue={settings.channelUrl} placeholder="https://t.me/..." />
              <span className={styles.muted}>{t("频道入口与独立联系地址分开维护。", "Manage the channel URL separately from the direct contact URL.")}</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="contact-url">{t("联系入口", "Contact URL")}</label>
              <input className={styles.input} id="contact-url" name="contactUrl" type="url" maxLength={500} defaultValue={settings.contactUrl} placeholder={t("没有联系人时留空", "Leave blank if there is no contact person")} />
            </div>
            <div className={styles.field}>
              <label htmlFor="site-url">{t("网站公开地址", "Public site URL")}</label>
              <input className={styles.input} id="site-url" name="siteUrl" type="url" maxLength={500} defaultValue={settings.siteUrl} placeholder={t("上线后填写，例如 https://example.com", "Enter the URL after launch, e.g. https://example.com")} />
            </div>
            <button className={styles.button} type="submit">{t("保存设置", "Save settings")}</button>
          </form>
        </section>

        <section className={styles.card}>
          <h2>{t("登录安全设置", "Sign-in security")}</h2>
          <p className={styles.muted}>{t(
            "首次可先用管理员账号和密码登录，再在这里配置安全验证。Turnstile 私钥和验证器密钥会加密保存。",
            "For the first sign-in, use the administrator username and password, then configure the security checks here. Turnstile secret and authenticator keys are encrypted at rest.",
          )}</p>
          {params.securityError && <p className={styles.error} role="alert">{localizeMessage(params.securityError, locale)}</p>}
          {params.securitySaved && <p className={styles.notice} role="status">{t("安全设置已保存。", "Security settings saved.")}</p>}
          {params.securityRequired && <p className={styles.notice} role="status">{t("请先配置管理员验证器，完成后才能使用其他后台功能。Turnstile 可按需启用。", "Configure the admin authenticator before using other admin features. Turnstile is optional.")}</p>}
          <p className={styles.notice} role="status">
            {t(`Turnstile：${security.turnstileConfigured ? "已启用" : "未启用"}。管理员双重验证：${security.adminTotpConfigured ? "已启用" : "未配置"}。请配置管理员验证器后使用其他后台功能，Turnstile 可按需启用。`,
              `Turnstile: ${security.turnstileConfigured ? "enabled" : "disabled"}. Admin two-factor authentication: ${security.adminTotpConfigured ? "enabled" : "not configured"}. Configure the authenticator before using other admin pages. Turnstile is optional.`)}
          </p>
          <form action={saveAdminSecurityAction}>
            <div className={styles.field}>
              <label htmlFor="turnstile-site-key">{t("Cloudflare Site Key", "Cloudflare Site Key")}</label>
              <input className={styles.input} id="turnstile-site-key" name="turnstileSiteKey" maxLength={255}
                defaultValue={security.turnstileSiteKey} autoComplete="off" />
            </div>
            <div className={styles.field}>
              <label htmlFor="turnstile-secret-key">{t("Cloudflare Secret Key", "Cloudflare Secret Key")}</label>
              <input className={styles.input} id="turnstile-secret-key" name="turnstileSecret" type="password"
                maxLength={255} autoComplete="new-password" placeholder={security.turnstileConfigured
                  ? t("已配置，留空表示不更换", "Configured. Leave blank to keep the current key")
                  : t("从 Cloudflare Turnstile 获取", "Get this from Cloudflare Turnstile")} />
            </div>
            <div className={styles.field}>
              <label htmlFor="turnstile-hostname">{t("网站域名", "Website hostname")}</label>
              <input className={styles.input} id="turnstile-hostname" name="turnstileHostname" maxLength={253}
                defaultValue={security.turnstileHostname} placeholder="pf.zzshu.cc" autoComplete="off" />
            </div>
            {security.turnstileConfigured && <label className={styles.field}>
              <span><input type="checkbox" name="disableTurnstile" /> {t("关闭 Turnstile", "Disable Turnstile")}</span>
            </label>}
            <p className={styles.muted}>{t(
              "启用时，Site Key、Secret Key 和域名都要填写。关闭 Turnstile 后，管理员和会员登录页都不再显示人机验证。",
              "When enabled, enter the Site Key, Secret Key and hostname. Disabling Turnstile removes the bot check from admin and member sign-in.",
            )}</p>
            <div className={styles.field}>
              <label htmlFor="admin-totp-secret">{t("管理员验证器密钥", "Admin authenticator secret")}</label>
              <input className={styles.input} id="admin-totp-secret" name="adminTotpSecret" type="password"
                maxLength={32} autoComplete="new-password" placeholder={security.adminTotpConfigured
                  ? t("已配置，留空表示不更换", "Configured. Leave blank to keep the current key")
                  : t("输入32位Base32密钥", "Enter the 32-character Base32 secret")} />
              <span className={styles.muted}>{t(
                "用 node scripts/security-keys.cjs admin <库外绝对路径> 生成密钥。先导入验证器，再输入密钥和当前6位动态码。更换密钥后需要重新登录。",
                "Generate a key with node scripts/security-keys.cjs admin <absolute-path-outside-the-project>. Add it to your authenticator, then enter the key and its current 6-digit code. Changing the key requires a new sign-in.",
              )}</span>
            </div>
            {security.adminTotpConfigured && <div className={styles.field}>
              <label htmlFor="current-admin-totp-code">{t("当前验证器动态码", "Current authenticator code")}</label>
              <input className={styles.input} id="current-admin-totp-code" name="currentAdminTotpCode"
                inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
            </div>}
            <div className={styles.field}>
              <label htmlFor="admin-totp-code">{t("验证器动态码", "Authenticator code")}</label>
              <input className={styles.input} id="admin-totp-code" name="adminTotpCode" inputMode="numeric"
                pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
            </div>
            <button className={styles.button} type="submit">{t("保存安全设置", "Save security settings")}</button>
          </form>
        </section>
      </div>
    </main>
  );
}
