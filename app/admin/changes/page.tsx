import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { getRecentChanges } from "../../../lib/db";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";

export const metadata = { robots: { index: false, follow: false } };

export default async function ChangesPage() {
  if (!(await hasAdminSession())) redirect((await getRequestAdminPath()) + "/login");
  const changes = getRecentChanges(100);

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>修改记录</h1>
            <p className={styles.muted}>显示最近100次业务信息变更，时间为中国标准时间。</p>
          </div>
        </div>
        <section className={styles.card}>
          {changes.length === 0 ? (
            <p className={styles.muted}>尚无修改记录。</p>
          ) : changes.map((entry) => (
            <article className={styles.changeRow} key={entry.id}>
              <time dateTime={entry.createdAt}>{new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(entry.createdAt))}</time>
              <div>
                <strong>{entry.stationName}</strong> · {entry.action}
                <pre className={styles.json}>{JSON.stringify(entry.changes, null, 2)}</pre>
              </div>
              <span className={styles.muted}>{entry.actor}</span>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
