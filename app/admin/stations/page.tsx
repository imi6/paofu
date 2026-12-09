import Link from "next/link";
import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { getAdminStations, getStationPublishIssues } from "../../../lib/db";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import type { CollectionStatus, PublicationStatus, ServiceType } from "../../../lib/types";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { StationForm } from "./station-form";
import { SelectAllStations, SelectionTools } from "./select-all";
import { ConfirmSubmitButton } from "./confirm-submit-button";
import {
  archiveStationAction,
  batchDeleteAction,
  batchPublicationAction,
  batchStatusAction,
  deleteStationAction,
  duplicateStationAction,
  restoreStationAction,
  updateStationPublicationAction,
} from "./actions";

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
  const searchQuery = (params.q ?? "").trim().slice(0, 80);
  const publicationFilter = ["draft", "published", "archived"].includes(params.publication ?? "")
    ? params.publication as PublicationStatus
    : "all";
  const collectionFilter = ["unknown", "collecting", "paused", "full"].includes(params.collection ?? "")
    ? params.collection as CollectionStatus
    : "all";
  const serviceFilter = ["coding", "distillation"].includes(params.type ?? "")
    ? params.type as ServiceType
    : "all";
  const searchText = searchQuery.toLocaleLowerCase("zh-CN");
  const visibleStations = stations.filter((station) => {
    if (publicationFilter !== "all" && station.publicationStatus !== publicationFilter) return false;
    if (collectionFilter !== "all" && station.collectionStatus !== collectionFilter) return false;
    if (serviceFilter !== "all" && !station.serviceTypes.includes(serviceFilter)) return false;
    if (!searchText) return true;

    const searchableText = [
      station.name,
      station.modelDescription,
      station.requirementText,
      ...station.platformTags,
      ...station.modelTags,
      ...station.quotes.flatMap((quote) => [quote.label, quote.amount, quote.unitText]),
    ].join(" ").toLocaleLowerCase("zh-CN");
    return searchableText.includes(searchText);
  });
  const publishIssuesByStation = new Map(
    visibleStations
      .filter((station) => station.publicationStatus === "draft")
      .map((station) => [station.id, getStationPublishIssues(station)]),
  );
  const publishReadyCount = [...publishIssuesByStation.values()].filter((issues) => issues.length === 0).length;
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
            <p className={styles.muted}>维护报价、业务信息和收量状态。当前筛选结果中有 {publishReadyCount} 条草稿已满足上线要求。</p>
          </div>
          <Link className={styles.button} href={adminPath + "/stations?new=1#station-editor"}>新增号台</Link>
        </div>

        {message && <p className={styles.error} role="alert">{message}</p>}
        {params.saved && <p className={styles.notice}>号台已保存。</p>}
        {params.updated && (
          <p className={styles.notice}>
            已更新 {params.updated} 个已发布号台的收量状态。
            {params.skipped ? `草稿未参与本次操作（${params.skipped} 个）。` : ""}
          </p>
        )}
        {params.published && <p className={styles.notice}>已上线 {params.published} 个号台。{params.skipped ? `已跳过 ${params.skipped} 个非草稿号台。` : ""}</p>}
        {params.unpublished && <p className={styles.notice}>已下线 {params.unpublished} 个号台，记录仍保留为草稿。{params.skipped ? `已跳过 ${params.skipped} 个非已发布号台。` : ""}</p>}
        {params.archived && <p className={styles.notice}>号台已归档。</p>}
        {params.restored && <p className={styles.notice}>号台已恢复为草稿，请核对后重新发布。</p>}
        {params.deleted && <p className={styles.notice}>已删除 {params.deleted} 个号台及其报价。</p>}
        {params.copied && <p className={styles.notice}>已复制为草稿，请检查内容后保存。</p>}

        {(showNew || editing) && <StationForm station={editing} error={message} adminPath={adminPath} />}

        <section className={styles.card + " " + styles.stationCard}>
          <div className={styles.tableHeading}>
            <div>
              <h2>号台记录</h2>
              <p className={styles.muted}>共 {stations.length} 条。草稿不会出现在公开网站，归档记录需要单独恢复。</p>
            </div>
            <span className={styles.countPill}>{stations.length} 条</span>
          </div>

          <form action={adminPath + "/stations"} method="get" className={styles.stationFilters}>
            <label className={styles.filterSearch}>
              <span>搜索号台</span>
              <input
                className={styles.input}
                type="search"
                name="q"
                maxLength={80}
                defaultValue={searchQuery}
                placeholder="名称、模型、要求或报价"
              />
            </label>
            <label className={styles.filterField}>
              <span>发布状态</span>
              <select className={styles.select} name="publication" defaultValue={publicationFilter}>
                <option value="all">全部状态</option>
                <option value="draft">草稿</option>
                <option value="published">已发布</option>
                <option value="archived">已归档</option>
              </select>
            </label>
            <label className={styles.filterField}>
              <span>收量状态</span>
              <select className={styles.select} name="collection" defaultValue={collectionFilter}>
                <option value="all">全部状态</option>
                <option value="unknown">待确认</option>
                <option value="collecting">收量中</option>
                <option value="paused">暂停</option>
                <option value="full">已满</option>
              </select>
            </label>
            <label className={styles.filterField}>
              <span>业务类型</span>
              <select className={styles.select} name="type" defaultValue={serviceFilter}>
                <option value="all">全部类型</option>
                <option value="coding">Coding</option>
                <option value="distillation">蒸馏</option>
              </select>
            </label>
            <button className={styles.button} type="submit">筛选</button>
            <Link className={styles.buttonSecondary} href={adminPath + "/stations"}>清除</Link>
            <span className={styles.filterResult}>
              显示 <strong>{visibleStations.length}</strong> / {stations.length}
            </span>
          </form>

          <form id="bulk-form" action={batchStatusAction} className={styles.bulkToolbar}>
            <div className={styles.bulkCopy}>
              <span className={styles.bulkEyebrow}>批量管理</span>
              <strong>先选择号台，再执行操作</strong>
              <span>上线草稿会检查必填项；下线后内容保留为草稿。</span>
              <SelectionTools />
            </div>
            <div className={styles.bulkActions}>
              <div className={styles.publicationActions}>
                <button
                  className={styles.button}
                  type="submit"
                  formAction={batchPublicationAction}
                  name="publicationStatus"
                  value="published"
                >批量上线</button>
                <button
                  className={styles.buttonSecondary}
                  type="submit"
                  formAction={batchPublicationAction}
                  name="publicationStatus"
                  value="draft"
                >批量下线</button>
              </div>
              <div className={styles.collectionActions}>
                <label className={styles.bulkStatusLabel} htmlFor="batch-status">收量状态</label>
                <select className={styles.select} id="batch-status" name="status" defaultValue="paused">
                  <option value="collecting">收量中</option>
                  <option value="paused">暂停</option>
                  <option value="full">已满</option>
                </select>
                <button className={styles.buttonSecondary} type="submit">更新状态</button>
              </div>
              <ConfirmSubmitButton
                className={styles.buttonDanger}
                formAction={batchDeleteAction}
                confirmMessage="确定永久删除所选号台吗？删除后无法恢复。"
              >
                批量删除
              </ConfirmSubmitButton>
            </div>
          </form>

          {stations.length === 0 ? (
            <p className={styles.muted}>还没有号台记录。可以先新增草稿，补齐信息后再发布。</p>
          ) : visibleStations.length === 0 ? (
            <p className={styles.filterNoResults}>没有符合条件的号台。调整筛选条件后再试。</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr><th className={styles.selectionColumn}><SelectAllStations className={styles.selectAllStations} /></th><th>号台</th><th>报价</th><th>发布状态</th><th>收量状态</th><th>更新时间</th><th>操作</th></tr>
                </thead>
                <tbody>
                  {visibleStations.map((station) => (
                    <tr key={station.id}>
                      <td>
                        <input form="bulk-form" aria-label={`选择${station.name}`} data-publication-status={station.publicationStatus} type="checkbox" name="ids" value={`${station.id}|${station.version}`} />
                      </td>
                      <td><Link className={styles.stationName} href={adminPath + `/stations?edit=${encodeURIComponent(station.id)}#station-editor`}>{station.name || "未命名号台"}</Link></td>
                      <td>{station.quotes.map((quote) => <div key={quote.id}>{quoteSummary(quote.amount, quote.unitText, quote.label)}</div>)}</td>
                      <td>
                        <span className={styles.status + " " + styles["publication" + station.publicationStatus]}>{publicationLabels[station.publicationStatus]}</span>
                        {station.publicationStatus === "draft" && (() => {
                          const issues = publishIssuesByStation.get(station.id) ?? [];
                          return (
                            <span
                              className={styles.readiness + " " + (issues.length ? styles.readinessPending : styles.readinessReady)}
                              title={issues.join("\n") || "已满足上线必填项"}
                            >
                              {issues[0] ?? "可以上线"}
                            </span>
                          );
                        })()}
                      </td>
                      <td><span className={styles.status + " " + styles["collection" + station.collectionStatus]}>{collectionLabels[station.collectionStatus]}</span></td>
                      <td>{station.publicUpdatedAt ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(station.publicUpdatedAt)) : "—"}</td>
                      <td>
                        <div className={styles.rowActions}>
                          <Link className={styles.smallButton} href={adminPath + `/stations?edit=${encodeURIComponent(station.id)}#station-editor`}>编辑</Link>
                          {station.publicationStatus !== "archived" && (
                            <form action={updateStationPublicationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <input type="hidden" name="version" value={station.version} />
                              <input
                                type="hidden"
                                name="publicationStatus"
                                value={station.publicationStatus === "draft" ? "published" : "draft"}
                              />
                              <button className={styles.smallButton} type="submit">
                                {station.publicationStatus === "draft" ? "上线" : "下线"}
                              </button>
                            </form>
                          )}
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
                          <form action={deleteStationAction}>
                            <input type="hidden" name="id" value={station.id} />
                            <input type="hidden" name="version" value={station.version} />
                            <ConfirmSubmitButton
                              className={`${styles.smallButton} ${styles.smallButtonDanger}`}
                              confirmMessage={`确定永久删除“${station.name}”吗？删除后无法恢复。`}
                            >
                              删除
                            </ConfirmSubmitButton>
                          </form>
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
