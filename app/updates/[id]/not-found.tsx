import Link from "next/link";
import { PortalShell } from "@/components/portal-shell";
import { Icon } from "@/components/portal-icons";
import { getI18n } from "@/lib/i18n-server";
import styles from "../updates.module.css";

export default async function UpdateNotFound() {
  const { t } = await getI18n();
  return <PortalShell>
    <div className={`${styles.page} ${styles.reader} ${styles.surface} ${styles.empty}`}>
      <Icon name="clock" size={32} />
      <h1>{t("动态已失效或不存在", "This update has expired or does not exist")}</h1>
      <p>{t("号台公告仅保留近 24 小时的内容，也可能已被撤回。", "Platform notices are kept for 24 hours and may be withdrawn earlier.")}</p>
      <div>
        <Link className="pf-btn" href="/updates">{t("返回行情动态", "Back to market updates")}</Link>
        <Link className="pf-btn pf-secondary" href="/platforms">{t("号台大厅", "Platforms")}</Link>
      </div>
    </div>
  </PortalShell>;
}
