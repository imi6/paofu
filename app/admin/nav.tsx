import Link from "next/link";
import { getRequestAdminPath } from "../../lib/request-admin-path";
import { logoutAction } from "./actions";
import styles from "./admin.module.css";

export async function AdminNavigation() {
  const adminPath = await getRequestAdminPath();
  return (
    <header className={styles.topbar}>
      <Link href="/" className={styles.brand}>跑付平台管理台</Link>
      <nav className={styles.nav} aria-label="管理导航">
        <Link href={adminPath + "/stations"} className={styles.navLink}>号台管理</Link>
        <Link href={adminPath + "/settings"} className={styles.navLink}>站点设置</Link>
        <Link href={adminPath + "/changes"} className={styles.navLink}>修改记录</Link>
        <form action={logoutAction}>
          <button className={styles.navButton} type="submit">退出登录</button>
        </form>
      </nav>
    </header>
  );
}
