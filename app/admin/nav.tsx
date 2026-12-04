import Link from "next/link";
import { logoutAction } from "./actions";
import styles from "./admin.module.css";

export function AdminNavigation() {
  return (
    <header className={styles.topbar}>
      <Link href="/" className={styles.brand}>CCMAX + Gemini 管理台</Link>
      <nav className={styles.nav} aria-label="管理导航">
        <Link href="/admin/stations" className={styles.navLink}>号台管理</Link>
        <Link href="/admin/settings" className={styles.navLink}>站点设置</Link>
        <Link href="/admin/changes" className={styles.navLink}>修改记录</Link>
        <form action={logoutAction}>
          <button className={styles.navButton} type="submit">退出登录</button>
        </form>
      </nav>
    </header>
  );
}
