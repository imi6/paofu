import { redirect } from "next/navigation";
import { adminLoginOptions, hasAdminSession } from "../../../lib/auth";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { loginAction } from "./actions";
import styles from "../admin.module.css";
import { LanguageSwitch } from "@/components/i18n";
import { Turnstile } from "@/components/turnstile";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getI18n } from "@/lib/i18n-server";

export const metadata = { robots: { index: false, follow: false } };

interface LoginPageProps {
  searchParams: Promise<{ error?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const adminPath = await getRequestAdminPath();
  if (await hasAdminSession()) redirect(adminPath + "/stations");
  const { error } = await searchParams;
  const { t } = await getI18n();
  const options = adminLoginOptions();
  const siteKey = turnstileSiteKey();

  return (
    <main className={styles.loginPage}>
      <section className={styles.loginCard}>
        <div className="pf-login-heading"><p className={styles.muted}>{t("跑付平台管理后台", "Paofu Admin")}</p><LanguageSwitch /></div>
        <h1>{t("管理员登录", "Admin sign-in")}</h1>
        <p className={styles.muted}>{t("使用部署时配置的管理员账号进入。", "Use the administrator account configured for this site.")}</p>
        {!options || (!siteKey && process.env.NODE_ENV === "production") ? (
          <p className={styles.error} role="alert">{t("管理员登录尚未配置完成。", "Admin sign-in is not configured.")}</p>
        ) : (
          <form action={loginAction}>
            {error === "invalid" && <p className={styles.error} role="alert">{t("登录失败，请检查账号、密码并重新验证。", "Sign-in failed. Check your credentials and try verification again.")}</p>}
            {error === "locked" && <p className={styles.error} role="alert">{t("尝试次数过多，请稍后再登录。", "Too many attempts. Try again later.")}</p>}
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
