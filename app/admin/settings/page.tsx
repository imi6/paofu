import { redirect } from "next/navigation";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { hasAdminSession } from "../../../lib/auth";
import { getSiteSettings } from "../../../lib/db";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { saveSettingsAction } from "./actions";

export const metadata = { robots: { index: false, follow: false } };

interface SettingsPageProps {
  searchParams: Promise<{ error?: string; saved?: string }>;
}

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  if (!(await hasAdminSession())) redirect((await getRequestAdminPath()) + "/login");
  const { locale, t } = await getI18n();
  const [settings, params] = await Promise.all([getSiteSettings(), searchParams]);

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
      </div>
    </main>
  );
}
