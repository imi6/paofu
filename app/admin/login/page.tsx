import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { loginAction } from "./actions";
import styles from "../admin.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface LoginPageProps {
  searchParams: Promise<{ error?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const adminPath = await getRequestAdminPath();
  if (await hasAdminSession()) redirect(adminPath + "/stations");
  const { error } = await searchParams;

  return (
    <main className={styles.loginPage}>
      <section className={styles.loginCard}>
        <p className={styles.muted}>跑付平台管理后台</p>
        <h1>管理员登录</h1>
        <p className={styles.muted}>使用部署时配置的管理员账号进入。</p>
        {error === "invalid" && <p className={styles.error} role="alert">账号或密码不正确。</p>}
        {error === "locked" && <p className={styles.error} role="alert">尝试次数过多，请稍后再登录。</p>}
        <form action={loginAction}>
          <div className={styles.field}>
            <label htmlFor="username">管理员账号</label>
            <input className={styles.input} id="username" name="username" autoComplete="username" required />
          </div>
          <div className={styles.field}>
            <label htmlFor="password">管理员密码</label>
            <input className={styles.input} id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          <button className={styles.button} type="submit">登录后台</button>
        </form>
      </section>
    </main>
  );
}
