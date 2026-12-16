import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { loginAction } from "./actions";
import styles from "../admin.module.css";
import { LanguageSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n-server";

export const metadata = { robots: { index: false, follow: false } };

interface LoginPageProps {
  searchParams: Promise<{ error?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const adminPath = await getRequestAdminPath();
  if (await hasAdminSession()) redirect(adminPath + "/stations");
  const { error } = await searchParams;
  const {t} = await getI18n();

  return (
    <main className={styles.loginPage}>
      <section className={styles.loginCard}>
        <div className="pf-login-heading"><p className={styles.muted}>{t("跑付平台管理后台", "Paofu Admin")}</p><LanguageSwitch /></div>
        <h1>{t("管理员登录", "Admin sign-in")}</h1>
        <p className={styles.muted}>{t("使用部署时配置的管理员账号进入。", "Use the administrator account configured for this site.")}</p>
        {error === "invalid" && <p className={styles.error} role="alert">{t("账号或密码不正确。", "Incorrect username or password.")}</p>}
        {error === "locked" && <p className={styles.error} role="alert">{t("尝试次数过多，请稍后再登录。", "Too many attempts. Try again later.")}</p>}
        <form action={loginAction}>
          <div className={styles.field}>
            <label htmlFor="username">{t("管理员账号", "Admin username")}</label>
            <input className={styles.input} id="username" name="username" autoComplete="username" required />
          </div>
          <div className={styles.field}>
            <label htmlFor="password">{t("管理员密码", "Password")}</label>
            <input className={styles.input} id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          <button className={styles.button} type="submit">{t("登录后台", "Sign in")}</button>
        </form>
      </section>
    </main>
  );
}
