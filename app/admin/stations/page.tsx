import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-access";
import { serviceLabel, statusLabel } from "@/lib/catalog";
import { displayTier, displayUnit, localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getAdminStations, getStationPublishIssues } from "../../../lib/db";
import { getPriceMeters } from "@/lib/usage-meters";
import { getPlatformGroups } from "@/lib/platform-groups";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import type { CollectionStatus, PublicationStatus, ServiceType } from "../../../lib/types";
import { SelectDropdown } from "@/components/select-dropdown";
import { StationMark } from "@/components/station-mark";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { StationForm } from "./station-form";
import { SelectAllStations, SelectionTools } from "./select-all";
import { ConfirmSubmitButton } from "./confirm-submit-button";
import {
  archiveStationAction,
  batchDeleteAction,
  batchPublishAction,
  batchStatusAction,
  batchUnpublishAction,
  deleteStationAction,
  duplicateStationAction,
  fetchMissingStationIconsAction,
  quickStationCollectionAction,
  quickStationPublicationAction,
  restoreStationAction,
  updateStationPublicationAction,
} from "./actions";
import { QuickStatusSelect } from "./quick-status";
import { StationReorder } from "./station-reorder";

export const metadata = { robots: { index: false, follow: false } };

interface StationsPageProps {
  searchParams: Promise<Record<string, string | undefined>>;
}

function englishCount(count: number | string, noun: string): string {
  return `${count} ${noun}${String(count) === "1" ? "" : "s"}`;
}

export default async function StationsPage({ searchParams }: StationsPageProps) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const { locale, t } = await getI18n();
  const publicationLabels: Record<PublicationStatus, string> = {
    draft: t("草稿", "Draft"),
    published: t("已发布", "Published"),
    archived: t("已归档", "Archived"),
  };
  const updatedTime = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });

  function quoteSummary(amount: string, unit: string, label: string): string {
    const prefix = label ? displayTier(label, locale) + t("：", ": ") : "";
    const suffix = unit ? ` / ${displayUnit(unit, locale)}` : t("（待确认单位）", " (unit pending)");
    return `${prefix}${amount || t("待补金额", "Amount pending")}${suffix}`;
  }

  const params = await searchParams;
  const [stations, platformGroups] = await Promise.all([getAdminStations(), getPlatformGroups()]);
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
      ...station.aliases,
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
  const meters = editing ? await getPriceMeters(editing.id) : [];
  const missingIconsCount = stations.filter((station) => station.websiteUrl.trim() && !station.iconUrl).length;
  const showNew = params.new === "1";
  const message = params.error;

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("号台管理", "Platform management")}</h1>
            <p className={styles.muted}>{t(
              `维护报价、业务信息和收量状态。当前筛选结果中有 ${publishReadyCount} 条草稿已满足上线要求。`,
              `Manage quotes, service details and intake status. Drafts ready to publish in the current results: ${publishReadyCount}.`,
            )}</p>
          </div>
          <div className={styles.headingActions}>
            {missingIconsCount > 0 && (
              <AdminActionForm action={fetchMissingStationIconsAction}>
                <button className={styles.buttonSecondary} type="submit">
                  {t(`自动抓取缺失图标 (${missingIconsCount})`, `Auto-fetch missing icons (${missingIconsCount})`)}
                </button>
              </AdminActionForm>
            )}
            <Link className={styles.button} href={adminPath + "/stations?new=1#station-editor"}>{t("新增号台", "Add platform")}</Link>
          </div>
        </div>

        {message && <FeedbackNotice tone="error" message={localizeMessage(message, locale)} clearParams={["error"]} triggerKey={Date.now()} />}
        {params.saved && <FeedbackNotice tone="success" message={t("号台已保存。", "Platform saved.")} clearParams={["saved"]} triggerKey={Date.now()} />}
        {params.updated && (
          <FeedbackNotice
            tone="success"
            message={`${t(`已更新 ${params.updated} 个已发布号台的收量状态。`, `Updated the intake status of ${englishCount(params.updated, "published platform")}.`)}${params.skipped ? t(`草稿未参与本次操作（${params.skipped} 个）。`, ` Skipped ${englishCount(params.skipped, "draft")}.`) : ""}`}
            clearParams={["updated", "skipped"]}
            triggerKey={Date.now()}
          />
        )}
        {params.published && (
          <FeedbackNotice
            tone="success"
            message={`${t(`已上线 ${params.published} 个号台。`, `Published ${englishCount(params.published, "platform")}.`)}${params.skipped ? t(`已跳过 ${params.skipped} 个非草稿号台。`, ` Skipped ${englishCount(params.skipped, "non-draft platform")}.`) : ""}`}
            clearParams={["published", "skipped"]}
            triggerKey={Date.now()}
          />
        )}
        {params.unpublished && (
          <FeedbackNotice
            tone="success"
            message={`${t(`已下线 ${params.unpublished} 个号台，记录仍保留为草稿。`, `Unpublished ${englishCount(params.unpublished, "platform")}. Records are retained as drafts.`)}${params.skipped ? t(`已跳过 ${params.skipped} 个非已发布号台。`, ` Skipped ${englishCount(params.skipped, "unpublished platform")}.`) : ""}`}
            clearParams={["unpublished", "skipped"]}
            triggerKey={Date.now()}
          />
        )}
        {params.archived && <FeedbackNotice tone="success" message={t("号台已归档。", "Platform archived.")} clearParams={["archived"]} triggerKey={Date.now()} />}
        {params.reordered && <FeedbackNotice tone="success" message={t("号台排序已保存。", "Platform order saved.")} clearParams={["reordered"]} triggerKey={Date.now()} />}
        {params.restored && <FeedbackNotice tone="success" message={t("号台已恢复为草稿，请核对后重新发布。", "Platform restored as a draft. Review it before publishing again.")} clearParams={["restored"]} triggerKey={Date.now()} />}
        {params.deleted && <FeedbackNotice tone="success" message={t(`已删除 ${params.deleted} 个号台及其报价。`, `Deleted ${englishCount(params.deleted, "platform")} and all associated quotes.`)} clearParams={["deleted"]} triggerKey={Date.now()} />}
        {params.copied && <FeedbackNotice tone="success" message={t("已复制为草稿，请检查内容后保存。", "Copied to a draft. Review the content before saving.")} clearParams={["copied"]} triggerKey={Date.now()} />}
        {params.iconsFetched !== undefined && (
          <FeedbackNotice
            tone="success"
            message={t(
              `已自动抓取 ${params.iconsFetched} 个号台图标${params.iconsFailed ? `，另有 ${params.iconsFailed} 个网址未能抓到图标（可在编辑页手动上传）` : ""}。`,
              `Auto-fetched ${englishCount(params.iconsFetched, "platform icon")}${params.iconsFailed ? `; ${params.iconsFailed} failed (you can upload custom icons in the editor)` : ""}.`,
            )}
            clearParams={["iconsFetched", "iconsFailed"]}
            triggerKey={Date.now()}
          />
        )}

        {(showNew || editing) && <StationForm key={editing?.id ?? "new"} station={editing} meters={meters} platformGroupPresets={platformGroups} error={message} adminPath={adminPath} />}

        <section className={styles.card + " " + styles.stationCard}>
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("号台记录", "Platform records")}</h2>
              <p className={styles.muted}>{t(
                `共 ${stations.length} 条。草稿不会出现在公开网站，归档记录需要单独恢复。`,
                `${englishCount(stations.length, "record")} in total. Drafts are hidden from the public site. Restore archived records individually.`,
              )}</p>
            </div>
            <span className={styles.countPill}>{t(`${stations.length} 条`, englishCount(stations.length, "record"))}</span>
          </div>

          <form action={adminPath + "/stations"} method="get" className={styles.stationFilters}>
            <label className={styles.filterSearch}>
              <span>{t("搜索号台", "Search platforms")}</span>
              <input
                className={styles.input}
                type="search"
                name="q"
                maxLength={80}
                defaultValue={searchQuery}
                placeholder={t("名称、别名、模型、要求或报价", "Name, alias, model, requirements or quote")}
              />
            </label>
            <label className={styles.filterField}>
              <span>{t("发布状态", "Publication status")}</span>
              <SelectDropdown
                name="publication"
                ariaLabel={t("发布状态", "Publication status")}
                defaultValue={publicationFilter}
                compact
                options={[
                  { value: "all", label: t("全部状态", "All statuses") },
                  { value: "draft", label: publicationLabels.draft },
                  { value: "published", label: publicationLabels.published },
                  { value: "archived", label: publicationLabels.archived },
                ]}
              />
            </label>
            <label className={styles.filterField}>
              <span>{t("收量状态", "Intake status")}</span>
              <SelectDropdown
                name="collection"
                ariaLabel={t("收量状态", "Intake status")}
                defaultValue={collectionFilter}
                compact
                options={[
                  { value: "all", label: t("全部状态", "All statuses") },
                  { value: "unknown", label: statusLabel("unknown", locale) },
                  { value: "collecting", label: statusLabel("collecting", locale) },
                  { value: "paused", label: statusLabel("paused", locale) },
                  { value: "full", label: statusLabel("full", locale) },
                ]}
              />
            </label>
            <label className={styles.filterField}>
              <span>{t("业务类型", "Service type")}</span>
              <SelectDropdown
                name="type"
                ariaLabel={t("业务类型", "Service type")}
                defaultValue={serviceFilter}
                compact
                options={[
                  { value: "all", label: t("全部类型", "All types") },
                  { value: "coding", label: serviceLabel("coding", locale) },
                  { value: "distillation", label: serviceLabel("distillation", locale) },
                ]}
              />
            </label>
            <button className={styles.button} type="submit">{t("筛选", "Filter")}</button>
            <Link className={styles.buttonSecondary} href={adminPath + "/stations"}>{t("清除", "Clear")}</Link>
            <span className={styles.filterResult}>
              {t("显示", "Showing")} <strong>{visibleStations.length}</strong> / {stations.length}
            </span>
          </form>

          <AdminActionForm
            id="bulk-form"
            action={batchStatusAction}
            actionsByButton={{
              publish: batchPublishAction,
              unpublish: batchUnpublishAction,
              delete: batchDeleteAction,
            }}
            className={styles.bulkToolbar}
          >
            <div className={styles.bulkCopy}>
              <span className={styles.bulkEyebrow}>{t("批量管理", "Bulk actions")}</span>
              <strong>{t("先选择号台，再执行操作", "Select platforms before choosing an action")}</strong>
              <span>{t("上线草稿会检查必填项；下线后内容保留为草稿。", "Publishing checks required fields. Unpublishing keeps the content as a draft.")}</span>
              <SelectionTools />
            </div>
            <div className={styles.bulkActions}>
              <div className={styles.publicationActions}>
                <button
                  className={styles.button}
                  type="submit"
                  data-action-key="publish"
                >{t("批量上线", "Publish selected")}</button>
                <button
                  className={styles.buttonSecondary}
                  type="submit"
                  data-action-key="unpublish"
                >{t("批量下线", "Unpublish selected")}</button>
              </div>
              <div className={styles.collectionActions}>
                <label className={styles.bulkStatusLabel} htmlFor="batch-status">{t("收量状态", "Intake status")}</label>
                <div className={styles.bulkSelectWrap}>
                  <SelectDropdown
                    id="batch-status"
                    name="status"
                    ariaLabel={t("收量状态", "Intake status")}
                    defaultValue="paused"
                    compact
                    options={[
                      { value: "collecting", label: statusLabel("collecting", locale) },
                      { value: "paused", label: statusLabel("paused", locale) },
                      { value: "full", label: statusLabel("full", locale) },
                    ]}
                  />
                </div>
                <button className={styles.buttonSecondary} type="submit">{t("更新状态", "Update status")}</button>
              </div>
              <ConfirmSubmitButton
                className={styles.buttonDanger}
                data-action-key="delete"
                confirmMessage={t("确定永久删除所选号台吗？删除后无法恢复。", "Permanently delete the selected platforms? This cannot be undone.")}
              >
                {t("批量删除", "Delete selected")}
              </ConfirmSubmitButton>
            </div>
          </AdminActionForm>

          {stations.length === 0 ? (
            <p className={styles.muted}>{t("还没有号台记录。可以先新增草稿，补齐信息后再发布。", "No platforms yet. Create a draft, then complete the details before publishing.")}</p>
          ) : visibleStations.length === 0 ? (
            <p className={styles.filterNoResults}>{t("没有符合条件的号台。调整筛选条件后再试。", "No matching platforms. Adjust the filters and try again.")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <StationReorder containerId="station-rows" />
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th className={styles.reorderColumn}>{t("排序", "Order")}</th>
                    <th className={styles.selectionColumn}><SelectAllStations className={styles.selectAllStations} /></th>
                    <th>{t("号台", "Platform")}</th>
                    <th>{t("报价", "Quotes")}</th>
                    <th>{t("发布状态", "Publication status")}</th>
                    <th>{t("收量状态", "Intake status")}</th>
                    <th>{t("更新时间", "Last updated")}</th>
                    <th>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody id="station-rows">
                  {visibleStations.map((station) => (
                    <tr key={station.id} data-station-id={station.id}>
                      <td className={styles.reorderColumn}>
                        <button
                          type="button"
                          className={styles.dragHandle}
                          data-station-drag-handle
                          aria-label={t(`拖动调整 ${station.name || "未命名号台"} 的排序（也可用上下方向键）`, `Drag to reorder ${station.name || "unnamed platform"} (or use the up/down arrow keys)`)}
                          title={t("长按拖动排序", "Hold and drag to reorder")}
                        >⋮⋮</button>
                      </td>
                      <td>
                        <input form="bulk-form" aria-label={t(`选择${station.name}`, `Select ${station.name}`)} data-publication-status={station.publicationStatus} type="checkbox" name="ids" value={`${station.id}|${station.version}`} />
                      </td>
                      <td>
                        <Link className={`${styles.stationName} ${styles.stationCell}`} href={adminPath + `/stations?edit=${encodeURIComponent(station.id)}#station-editor`}>
                          <StationMark stationId={station.id} name={station.name || "?"} platform={station.platformTags[0]} iconUrl={station.iconUrl} size={26} />
                          <span>{station.name || t("未命名号台", "Unnamed platform")}</span>
                        </Link>
                      </td>
                      <td>{station.quotes.map((quote) => <div key={quote.id}>{quoteSummary(quote.amount, quote.unitText, quote.label)}</div>)}</td>
                      <td>
                        <QuickStatusSelect
                          action={quickStationPublicationAction}
                          id={station.id}
                          version={station.version}
                          name="publicationStatus"
                          value={station.publicationStatus}
                          ariaLabel={t(`设置 ${station.name} 发布状态`, `Set publication status for ${station.name}`)}
                          toneClass={styles["publication" + station.publicationStatus]}
                          options={station.publicationStatus === "archived" ? [
                            { value: "archived", label: publicationLabels.archived },
                            { value: "draft", label: publicationLabels.draft },
                          ] : station.publicationStatus === "draft" ? [
                            { value: "draft", label: publicationLabels.draft },
                            { value: "published", label: publicationLabels.published },
                          ] : [
                            { value: "published", label: publicationLabels.published },
                            { value: "draft", label: publicationLabels.draft },
                            { value: "archived", label: publicationLabels.archived },
                          ]}
                        />
                        {station.publicationStatus === "draft" && (() => {
                          const issues = (publishIssuesByStation.get(station.id) ?? []).map((issue) => localizeMessage(issue, locale));
                          return (
                            <span
                              className={styles.readiness + " " + (issues.length ? styles.readinessPending : styles.readinessReady)}
                              title={issues.join("\n") || t("已满足上线必填项", "All required fields are complete")}
                            >
                              {issues[0] ?? t("可以上线", "Ready to publish")}
                            </span>
                          );
                        })()}
                      </td>
                      <td>
                        {station.publicationStatus === "published" ? (
                          <QuickStatusSelect
                            action={quickStationCollectionAction}
                            id={station.id}
                            version={station.version}
                            name="collectionStatus"
                            value={station.collectionStatus}
                            ariaLabel={t(`设置 ${station.name} 收量状态`, `Set intake status for ${station.name}`)}
                            toneClass={styles["collection" + station.collectionStatus]}
                            options={[
                              ...(station.collectionStatus === "unknown"
                                ? [{ value: "unknown", label: statusLabel("unknown", locale), disabled: true }]
                                : []),
                              { value: "collecting", label: statusLabel("collecting", locale) },
                              { value: "paused", label: statusLabel("paused", locale) },
                              { value: "full", label: statusLabel("full", locale) },
                            ]}
                          />
                        ) : (
                          <span className={styles.status + " " + styles["collection" + station.collectionStatus]}>{statusLabel(station.collectionStatus, locale)}</span>
                        )}
                      </td>
                      <td>{station.publicUpdatedAt ? updatedTime.format(new Date(station.publicUpdatedAt)) : "—"}</td>
                      <td>
                        <div className={styles.rowActions}>
                          <Link className={styles.smallButton} href={adminPath + `/stations?edit=${encodeURIComponent(station.id)}#station-editor`}>{t("编辑", "Edit")}</Link>
                          {station.publicationStatus !== "archived" && (
                            <AdminActionForm action={updateStationPublicationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <input type="hidden" name="version" value={station.version} />
                              <input
                                type="hidden"
                                name="publicationStatus"
                                value={station.publicationStatus === "draft" ? "published" : "draft"}
                              />
                              <button className={styles.smallButton} type="submit">
                                {station.publicationStatus === "draft" ? t("上线", "Publish") : t("下线", "Unpublish")}
                              </button>
                            </AdminActionForm>
                          )}
                          {station.publicationStatus === "archived" ? (
                            <AdminActionForm action={restoreStationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <input type="hidden" name="version" value={station.version} />
                              <button className={styles.smallButton} type="submit">{t("恢复草稿", "Restore as draft")}</button>
                            </AdminActionForm>
                          ) : (
                            <AdminActionForm action={duplicateStationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <button className={styles.smallButton} type="submit">{t("复制", "Duplicate")}</button>
                            </AdminActionForm>
                          )}
                          {station.publicationStatus !== "archived" && (
                            <AdminActionForm action={archiveStationAction}>
                              <input type="hidden" name="id" value={station.id} />
                              <input type="hidden" name="version" value={station.version} />
                              <button className={styles.smallButton} type="submit">{t("归档", "Archive")}</button>
                            </AdminActionForm>
                          )}
                          <AdminActionForm action={deleteStationAction}>
                            <input type="hidden" name="id" value={station.id} />
                            <input type="hidden" name="version" value={station.version} />
                            <ConfirmSubmitButton
                              className={`${styles.smallButton} ${styles.smallButtonDanger}`}
                              confirmMessage={t(`确定永久删除“${station.name}”吗？删除后无法恢复。`, `Permanently delete “${station.name}”? This cannot be undone.`)}
                            >
                              {t("删除", "Delete")}
                            </ConfirmSubmitButton>
                          </AdminActionForm>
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
