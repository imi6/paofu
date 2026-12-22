import Link from "next/link";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getI18n } from "@/lib/i18n-server";
import { LanguageSwitch } from "@/components/i18n";
import { SiteIcon } from "@/components/icon-provider";
import { logoutAction } from "./actions";
import { AdminNavLinks } from "./nav-links";
import styles from "./admin.module.css";

const sections = [
  ["stations", "号台管理", "Platforms"], ["market", "行情配置", "Market settings"],
  ["announcements", "公告管理", "Announcements"],
  ["inventory", "号池管理", "Inventory"], ["members", "会员总表", "Members"],
  ["withdrawals", "提现申请", "Withdrawals"],
  ["openings", "开户与绑定审核", "Applications & links"], ["usage", "用量计量", "Usage meters"],
  ["suppliers", "供应商账号查询", "Supplier account lookup"],
  ["billing", "账单核算", "Billing"], ["telegram", "机器人", "Bot"],
  ["settings", "站点设置", "Settings"], ["changes", "修改记录", "Activity log"],
  ["security", "安全事件", "Security events"],
] as const;

export async function AdminNavigation({ setupOnly = false }: { setupOnly?: boolean } = {}) {
  const [adminPath, { t }] = await Promise.all([getRequestAdminPath(), getI18n()]);
  const items = sections.filter(([page]) => !setupOnly || page === "settings").map(([page, zh, en]) => ({
    href: `${adminPath}/${page}`,
    label: t(zh, en),
    iconKey: `admin-${page}` as const,
  }));
  return (
    <header className={styles.topbar}>
      <Link href="/" className={styles.brand}>
        <SiteIcon iconKey="admin-brand" size={30}>
          <span className={styles.brandMark} aria-hidden="true">{t("跑", "P")}</span>
        </SiteIcon>
        {t("跑付平台管理台", "Paofu Admin")}
      </Link>
      <nav className={styles.nav} aria-label={t("管理导航", "Admin navigation")}>
        <AdminNavLinks items={items} />
        <form action={logoutAction}>
          <button className={styles.navButton} type="submit">
            <SiteIcon iconKey="admin-logout" size={14} className={styles.navIcon} />
            {t("退出登录", "Sign out")}
          </button>
        </form>
        <LanguageSwitch />
      </nav>
    </header>
  );
}
