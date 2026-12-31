import Link from "next/link";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getI18n } from "@/lib/i18n-server";
import { LanguageSwitch } from "@/components/i18n";
import { ThemeToggle } from "@/components/theme-toggle";
import { SiteIcon } from "@/components/icon-provider";
import { logoutAction } from "./actions";
import { AdminNavLinks, type AdminNavGroup } from "./nav-links";
import styles from "./admin.module.css";

const navGroups = [
  {
    zh: "核心业务",
    en: "Operations",
    items: [
      ["stations", "号台管理", "Platforms"],
      ["market", "行情配置", "Market settings"],
      ["announcements", "公告管理", "Announcements"],
      ["guides", "平台图文教程", "Tutorials"],
      ["inventory", "号池管理", "Inventory"],
      ["partners", "合作工单", "Partner tickets"],
    ],
  },
  {
    zh: "会员与结算",
    en: "Members & Billing",
    items: [
      ["members", "会员总表", "Members"],
      ["withdrawals", "提现申请", "Withdrawals"],
      ["openings", "账号绑定", "Account bindings"],
      ["billing", "账单核算", "Billing"],
    ],
  },
  {
    zh: "用量与渠道",
    en: "Usage & Suppliers",
    items: [
      ["usage", "用量计量", "Usage meters"],
      ["suppliers", "供应商账号查询", "Supplier account lookup"],
    ],
  },
  {
    zh: "系统与安全",
    en: "System & Security",
    items: [
      ["telegram", "机器人", "Bot"],
      ["settings", "站点设置", "Settings"],
      ["changes", "修改记录", "Activity log"],
      ["security", "安全事件", "Security events"],
    ],
  },
] as const;

export async function AdminNavigation({ setupOnly = false }: { setupOnly?: boolean } = {}) {
  const [adminPath, { t }] = await Promise.all([getRequestAdminPath(), getI18n()]);

  const groups: AdminNavGroup[] = navGroups
    .map(group => ({
      title: t(group.zh, group.en),
      items: group.items
        .filter(([page]) => !setupOnly || page === "settings")
        .map(([page, zh, en]) => ({
          href: `${adminPath}/${page}`,
          label: t(zh, en),
          iconKey: `admin-${page}` as const,
        })),
    }))
    .filter(group => group.items.length > 0);

  return (
    <aside className={styles.sidebar} aria-label={t("管理导航", "Admin navigation")}>
      <div className={styles.sidebarTop}>
        <Link href="/" className={styles.brand} title={t("返回前台首页", "Back to storefront")}>
          <SiteIcon iconKey="admin-brand" size={34}>
            <span className={styles.brandMark} aria-hidden="true">{t("跑", "P")}</span>
          </SiteIcon>
          <span className={styles.brandText}>
            <strong>{t("跑付平台管理台", "Paofu Admin")}</strong>
            <small>{t("返回前台首页 ↗", "View storefront ↗")}</small>
          </span>
        </Link>
      </div>

      <AdminNavLinks
        groups={groups}
        menuLabel={t("展开栏目菜单", "Toggle menu")}
        footer={(
          <div className={styles.sidebarFooter}>
            <form action={logoutAction} className={styles.logoutForm}>
              <button className={styles.navButton} type="submit">
                <SiteIcon iconKey="admin-logout" size={15} className={styles.navIcon} />
                <span>{t("退出登录", "Sign out")}</span>
              </button>
            </form>
            <div className={styles.sidebarUtils}>
              <ThemeToggle />
              <LanguageSwitch />
            </div>
          </div>
        )}
      />
    </aside>
  );
}
