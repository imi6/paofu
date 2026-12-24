import { redirect } from "next/navigation";
import { adminLoginOptions, hasAdminSession } from "../../../lib/auth";
import { adminHome } from "@/lib/admin-access";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { loginAction } from "./actions";
import styles from "../admin.module.css";
import { LanguageSwitch } from "@/components/i18n";
import { FeedbackNotice } from "@/components/feedback-popup";
import { Turnstile } from "@/components/turnstile";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getI18n } from "@/lib/i18n-server";

export const metadata = { robots: { index: false, follow: false } };

interface LoginPageProps {
  searchParams: Promise<{ error?: string; securityUpdated?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const adminPath = await getRequestAdminPath();
  if (await hasAdminSession()) redirect(await adminHome(adminPath));
  const { error, securityUpdated } = await searchParams;
  const { t } = await getI18n();
  const [options, siteKey] = await Promise.all([adminLoginOptions(), turnstileSiteKey()]);

  return (
    <main className={styles.loginPage}>
      <section className={styles.loginCard}>
        <div className="pf-login-heading"><p className={styles.muted}>{t("跑付平台管理后台", "Paofu Admin")}</p><LanguageSwitch /></div>
        <h1>{t("管理员登录", "Admin sign-in")}</h1>
        <p className={styles.muted}>{t("使用部署时配置的管理员账号进入。", "Use the administrator account configured for this site.")}</p>
        {securityUpdated && <FeedbackNotice tone="success" message={t("验证器设置已更新，请使用新密钥生成的动态码重新登录。", "Authenticator settings were updated. Sign in with a code from the new key.")} clearParams={["securityUpdated"]} triggerKey={Date.now()} />}
        {!options ? (
          <p className={styles.error} role="alert">{t("管理员登录尚未配置完成。", "Admin sign-in is not configured.")}</p>
        ) : (
          <form action={loginAction}>
            {!options.requiresTotp && <p className={styles.notice} role="status">
              {t("首次登录后请前往站点设置配置管理员验证器。Turnstile 可按需启用。", "After your first sign-in, configure the admin authenticator in Site Settings. Turnstile is optional.")}
            </p>}
            {error === "invalid" && <FeedbackNotice tone="error" message={t("登录失败，请检查账号、密码并重新验证。", "Sign-in failed. Check your credentials and try verification again.")} clearParams={["error"]} triggerKey={Date.now()} />}
            {error === "locked" && <FeedbackNotice tone="error" message={t("尝试次数过多，请稍后再登录。", "Too many attempts. Try again later.")} clearParams={["error"]} triggerKey={Date.now()} />}
            <div className={styles.field}>
              <label htmlFor="username">{t("管理员账号", "Admin username")}</label>
              <input className={styles.input} id="username" name="username" autoComplete="username" required />
            </div>
            <div className={styles.field}>
              <label htmlFor="password">{t("管理员密码", "Password")}</label>
              <input className={styles.input} id="password" name="password" type="password" autoComplete="current-password" required />
            </div>
            {options.requiresTotp && (
              <div className={styles.field}>
                <label htmlFor="totp">{t("验证器动态码（6 位数字）", "Authenticator code (6 digits)")}</label>
                <input className={styles.input} id="totp" name="totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
              </div>
            )}
            {siteKey && <Turnstile siteKey={siteKey} action="admin_login" resetKey={error ? Date.now() : 0} />}
            <button className={styles.button} type="submit">{t("登录后台", "Sign in")}</button>
          </form>
        )}
      </section>
    </main>
  );
}
