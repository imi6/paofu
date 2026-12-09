import { redirect } from "next/navigation";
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
  const [settings, params] = await Promise.all([getSiteSettings(), searchParams]);

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>站点设置</h1>
            <p className={styles.muted}>修改网站介绍、公告和联系入口。</p>
          </div>
        </div>
        {params.error && <p className={styles.error} role="alert">{params.error}</p>}
        {params.saved && <p className={styles.notice}>站点设置已保存。</p>}

        <section className={styles.card}>
          <form action={saveSettingsAction}>
            <div className={styles.field}>
              <label htmlFor="site-name">站点名称</label>
              <input className={styles.input} id="site-name" name="siteName" maxLength={40} defaultValue={settings.siteName} required />
            </div>
            <div className={styles.field}>
              <label htmlFor="introduction">首页介绍</label>
              <textarea className={styles.textarea} id="introduction" name="introduction" maxLength={300} defaultValue={settings.introduction} />
            </div>
            <div className={styles.field}>
              <label htmlFor="announcement">首页公告</label>
              <textarea className={styles.textarea} id="announcement" name="announcement" maxLength={300} defaultValue={settings.announcement} placeholder="每行填写一条公告，留空时不显示公告" />
              <span className={styles.muted}>每行一条，访客可在弹窗中逐条阅读。</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="cooperation">合作说明</label>
              <textarea className={styles.textarea} id="cooperation" name="cooperationText" maxLength={1000} defaultValue={settings.cooperationText} />
            </div>
            <div className={styles.field}>
              <label htmlFor="channel-url">频道链接</label>
              <input className={styles.input} id="channel-url" name="channelUrl" type="url" maxLength={500} defaultValue={settings.channelUrl} placeholder="https://t.me/..." />
              <span className={styles.muted}>频道入口与独立联系地址分开维护。</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="contact-url">联系入口</label>
              <input className={styles.input} id="contact-url" name="contactUrl" type="url" maxLength={500} defaultValue={settings.contactUrl} placeholder="没有联系人时留空" />
            </div>
            <div className={styles.field}>
              <label htmlFor="site-url">网站公开地址</label>
              <input className={styles.input} id="site-url" name="siteUrl" type="url" maxLength={500} defaultValue={settings.siteUrl} placeholder="上线后填写，例如 https://example.com" />
            </div>
            <button className={styles.button} type="submit">保存设置</button>
          </form>
        </section>
      </div>
    </main>
  );
}
