import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-access";
import { getAdminStations } from "@/lib/db";
import { getAdminGuides } from "@/lib/guides";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import { AdminActionForm } from "../admin-action-form";
import styles from "../admin.module.css";
import { GuideForm } from "./guide-form";
import { GuideBindSelect } from "./bind-select";
import { bindGuideAction, deleteGuideAction, importDefaultGuidesAction } from "./actions";

export const metadata = { robots: { index: false, follow: false } };

type Props = { searchParams: Promise<{ edit?: string; saved?: string; deleted?: string; bound?: string; imported?: string }> };

export default async function GuidesAdminPage({ searchParams }: Props) {
  await requireAdminPage();
  const [{ t, locale }, adminPath, guides, stations, params] = await Promise.all([
    getI18n(), getRequestAdminPath(), getAdminGuides(), getAdminStations(), searchParams,
  ]);
  const editing = params.edit === "new" ? null : params.edit ? guides.find(guide => guide.id === params.edit) ?? null : null;
  const showForm = params.edit === "new" || Boolean(editing);
  const stationOptions = stations.map(({ id, name, publicationStatus }) => ({ id, name, publicationStatus }));

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("平台图文教程", "Platform tutorials")}</h1>
            <p className={styles.muted}>
              {t("创建站内图文步骤或外部链接教程，选择号台并保存即可绑定到该号台详情页。", "Create built-in step tutorials or external links. Select a platform and save to bind it to that platform's detail page.")}
            </p>
          </div>
          <div className={styles.actions}>
            <AdminActionForm action={importDefaultGuidesAction}>
              <button className={styles.buttonSecondary} type="submit">{t("导入默认教程链接", "Import default tutorial links")}</button>
            </AdminActionForm>
            <Link className={styles.button} href={`${adminPath}/guides?edit=new`}>{t("新建教程", "New tutorial")}</Link>
          </div>
        </div>

        {params.saved === "1" && <FeedbackNotice tone="success" message={t("教程已保存。", "Tutorial saved.")} clearParams={["saved"]} triggerKey={Date.now()} />}
        {params.deleted === "1" && <FeedbackNotice tone="success" message={t("教程已删除。", "Tutorial deleted.")} clearParams={["deleted"]} triggerKey={Date.now()} />}
        {params.bound === "1" && <FeedbackNotice tone="success" message={t("号台绑定已保存。", "Platform binding saved.")} clearParams={["bound"]} triggerKey={Date.now()} />}
        {params.imported && <FeedbackNotice tone="success" message={t(`已导入 ${params.imported} 条默认教程链接。`, `Imported ${params.imported} default tutorial links.`)} clearParams={["imported"]} triggerKey={Date.now()} />}

        {showForm && (
          <section>
            <div className={styles.tableHeading}>
              <h2>{editing ? t(`编辑教程 · ${editing.title}`, `Edit tutorial · ${editing.title}`) : t("新建教程", "New tutorial")}</h2>
            </div>
            <GuideForm key={editing?.id ?? "new"} guide={editing} stations={stationOptions} adminPath={adminPath} />
          </section>
        )}

        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{t("教程列表", "Tutorials")}</h2>
            <span className={styles.muted}>{t(`共 ${guides.length} 条`, `${guides.length} total`)}</span>
          </div>
          {!guides.length ? (
            <p className={styles.muted}>{t("暂无教程，可点击右上角导入默认教程链接或新建教程。", "No tutorials yet. Import the default links or create one above.")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("标题", "Title")}</th>
                    <th>{t("平台 / 模型", "Platform / model")}</th>
                    <th>{t("类型", "Type")}</th>
                    <th>{t("状态", "Status")}</th>
                    <th>{t("绑定号台", "Bound platform")}</th>
                    <th>{t("排序", "Order")}</th>
                    <th>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {guides.map(guide => (
                    <tr key={guide.id}>
                      <td>
                        <strong>{guide.title}</strong>
                        {guide.summary && <><br /><span className={styles.muted}>{guide.summary}</span></>}
                      </td>
                      <td>{guide.platform || "—"}{guide.model ? ` · ${guide.model}` : ""}</td>
                      <td>{guide.mode === "link" ? t("外部链接", "External link") : t(`站内图文（${guide.steps.length} 步）`, `Built-in (${guide.steps.length} steps)`)}</td>
                      <td>{guide.publicationStatus === "published" ? t("已发布", "Published") : t("草稿", "Draft")}</td>
                      <td>
                        <GuideBindSelect
                          id={guide.id}
                          version={guide.version}
                          stationId={guide.stationId}
                          stations={stationOptions}
                          action={bindGuideAction}
                        />
                      </td>
                      <td>{guide.sortOrder}</td>
                      <td>
                        <Link className={styles.smallButton} href={`${adminPath}/guides?edit=${encodeURIComponent(guide.id)}`}>{t("编辑", "Edit")}</Link>{" "}
                        <AdminActionForm action={deleteGuideAction}>
                          <input type="hidden" name="id" value={guide.id} />
                          <button className={styles.smallButton} type="submit">{t("删除", "Delete")}</button>
                        </AdminActionForm>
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
