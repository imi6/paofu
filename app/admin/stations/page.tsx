import Link from "next/link";
import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { getAdminStations } from "../../../lib/db";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import type { CollectionStatus, PublicationStatus } from "../../../lib/types";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { StationForm } from "./station-form";
import { archiveStationAction, batchStatusAction, duplicateStationAction, restoreStationAction } from "./actions";

export const metadata = { robots: { index: false, follow: false } };

interface StationsPageProps {
  searchParams: Promise<Record<string, string | undefined>>;
}

const publicationLabels: Record<PublicationStatus, string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已归档",
};

const collectionLabels: Record<CollectionStatus, string> = {
  unknown: "待确认",
  collecting: "收量中",
  paused: "暂停",
  full: "已满",
};

function quoteSummary(amount: string, unit: string, label: string): string {
  const formatted = `${label ? `${label}：` : ""}${amount || "待补金额"}${unit ? ` / ${unit}` : "（待确认单位）"}`;
  return formatted;
}

export default async function StationsPage({ searchParams }: StationsPageProps) {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");
  const params = await searchParams;
  const stations = getAdminStations();
  const editing = params.edit ? stations.find((station) => station.id === params.edit) ?? null : null;
  const showNew = params.new === "1";
  const message = params.error;

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>号台管理</h1>
            <p className={styles.muted}>维护报价、业务信息和收量状态。只有已发布记录会出现在网站上。</p>
          </div>
          <Link className={styles.button} href={adminPath + "/stations?new=1#station-editor"}>新增号台</Link>
        </div>

        {message && <p className={styles.error} role="alert">{message}</p>}
        {params.saved && <p className={styles.notice}>号台已保存。</p>}
        {params.updated && <p className={styles.notice}>收量状态已更新。</p>}
        {params.archived && <p className={styles.notice}>号台已归档。</p>}
        {params.restored && <p className={styles.notice}>号台已恢复为草稿，请核对后重新发布。</p>}
        {params.copied && <p className={styles.notice}>已复制为草稿，请检查内容后保存。</p>}

        {(showNew || editing) && <StationForm station={editing} error={message} adminPath={adminPath} />}

        <section className={styles.card}>
          <h2>号台记录 <span className={styles.muted}>共 {stations.length} 条</span></h2>
          <form id="bulk-form" action={batchStatusAction} className={styles.actions}>
            <label className={styles.label} htmlFor="batch-status">批量设置已发布号台</label>
            <select className={styles.select} id="batch-status" name="status" defaultValue="paused" style={{ width: "auto" }}>
              <option value="collecting">收量中</option>
              <option value="paused">暂停</option>
              <option value="full">已满</option>
            </select>
            <button className={styles.buttonSecondary} type="submit">更新选中项</button>
          </form>

          {stations.length === 0 ? (
            <p className={styles.muted}>还没有号台记录。可以先新增草稿，补齐信息后再发布。</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr><th>选择</th><th>号台</th><th>报价</th><th>状态</th><th>收量</th><th>更新时间</th><th>操作</th></tr>
                </thead>
                <tbody>
                  {stations.map((station) => (
                    <tr key={station.id}>
                      <td>
                        {station.publicationStatus === "published" && <input form="bulk-form" aria-label={`选择${station.name}`} type="checkbox" name="ids" value={`${station.id}|${station.version}`} />}
                      </td>
                      <td><Link className={styles.stationName} href={adminPath + `/stations?edit=${encodeURIComponent(station.id)}#station-editor`}>{station.name || "未命名号台"}</Link></td>
                      <td>{station.quotes.map((quote) => <div key={quote.id}>{quoteSummary(quote.amount, quote.unitText, quote.label)}</div>)}</td>
                      <td><span className={styles.status}>{publicationLabels[station.publicationStatus]}</span></td>
                      <td><span className={styles.status}>{collectionLabels[station.collectionStatus]}</span></td>
                      <td>{station.publicUpdatedAt ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(station.publicUpdatedAt)) : "—"}</td>
                      <td>
                        <div className={styles.rowActions}>
                          <Link className={styles.smallButton} href={adminPath + `/stations?edit=${encodeURIComponent(station.id)}#station-editor`}>编辑</Link>
                          {station.publicationStatus === "archived" ? (
                            <form action={restoreStationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <input type="hidden" name="version" value={station.version} />
                              <button className={styles.smallButton} type="submit">恢复草稿</button>
                            </form>
                          ) : (
                            <form action={duplicateStationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <button className={styles.smallButton} type="submit">复制</button>
                            </form>
                          )}
                          {station.publicationStatus !== "archived" && (
                            <form action={archiveStationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <input type="hidden" name="version" value={station.version} />
                              <button className={styles.smallButton} type="submit">归档</button>
                            </form>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
