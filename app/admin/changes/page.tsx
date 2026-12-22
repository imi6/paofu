import { requireAdminPage } from "@/lib/admin-access";
import { serviceLabel, statusLabel } from "@/lib/catalog";
import { displayTier, displayUnit } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { ICON_GROUPS } from "@/lib/icon-catalog";
import { getRecentChanges } from "../../../lib/db";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import { clearChangeHistoryAction } from "./actions";
import styles from "../admin.module.css";

export const metadata = { robots: { index: false, follow: false } };

type Change = Awaited<ReturnType<typeof getRecentChanges>>[number];
type I18n = Awaited<ReturnType<typeof getI18n>>;

const changeFieldLabels: Record<string, [string, string]> = {
  binding: ["账号绑定", "Account link"],
  name: ["名称", "Name"],
  websiteUrl: ["网址", "Website URL"],
  platformTags: ["平台", "Platforms"],
  serviceTypes: ["业务类型", "Service types"],
  modelTags: ["模型标签", "Model tags"],
  modelDescription: ["模型说明", "Model description"],
  accountTags: ["套餐标签", "Plan tags"],
  requirementText: ["套餐", "Plan"],
  collectionStatus: ["收量状态", "Collection status"],
  publicationStatus: ["发布状态", "Publication status"],
  publicNote: ["公开备注", "Public note"],
  internalNote: ["内部备注", "Internal note"],
  sourceText: ["原始材料", "Source material"],
  isPinned: ["置顶", "Pinned"],
  instantSettlement: ["随时结算", "Instant settlement"],
  sortOrder: ["排序", "Sort order"],
  quotes: ["报价", "Quotes"],
  siteName: ["站点名称", "Site name"],
  introduction: ["站点介绍", "Site introduction"],
  announcement: ["站点公告", "Site announcements"],
  cooperationText: ["合作说明", "Partnership details"],
  channelUrl: ["频道链接", "Channel URL"],
  contactUrl: ["联系链接", "Contact URL"],
  siteUrl: ["网站地址", "Site URL"],
  localEnabled: ["本地会员账号", "Local member accounts"],
  registrationOpen: ["开放注册", "Registration open"],
  emailMode: ["邮箱验证模式", "Email verification mode"],
  allowDomains: ["允许注册的邮箱域名", "Allowed email domains"],
  denyDomains: ["禁止注册的邮箱域名", "Blocked email domains"],
  blockDisposable: ["屏蔽临时邮箱", "Block disposable email addresses"],
  clearedCount: ["清理记录数", "Cleared entries"],
};

const actionLabels = new Map([
  ["批准账号绑定", "Account link approved"],
  ["拒绝账号绑定", "Account link rejected"],
  ["新增", "Added"],
  ["创建", "Created"],
  ["编辑", "Edited"],
  ["修改", "Edited"],
  ["更新", "Updated"],
  ["发布", "Published"],
  ["上线", "Published"],
  ["下线", "Unpublished"],
  ["归档", "Archived"],
  ["恢复", "Restored"],
  ["删除", "Deleted"],
  ["置顶", "Pinned"],
  ["新增号台", "Platform added"],
  ["创建号台", "Platform created"],
  ["新建号台", "Platform created"],
  ["复制号台", "Platform duplicated"],
  ["编辑号台", "Platform edited"],
  ["修改号台", "Platform edited"],
  ["更新号台", "Platform updated"],
  ["保存号台", "Platform saved"],
  ["修改号台信息", "Platform details edited"],
  ["更新号台信息", "Platform details updated"],
  ["保存草稿", "Draft saved"],
  ["发布号台", "Platform published"],
  ["上线号台", "Platform published"],
  ["下线号台", "Platform unpublished"],
  ["归档号台", "Platform archived"],
  ["恢复号台", "Platform restored"],
  ["删除号台", "Platform deleted"],
  ["永久删除号台", "Platform permanently deleted"],
  ["置顶号台", "Platform pinned"],
  ["取消置顶", "Platform unpinned"],
  ["调整排序", "Sort order changed"],
  ["更新报价", "Quotes updated"],
  ["修改收量状态", "Collection status changed"],
  ["修改发布状态", "Publication status changed"],
  ["批量更新收量状态", "Intake status updated in bulk"],
  ["批量上线号台", "Platforms published in bulk"],
  ["批量下线号台", "Platforms unpublished in bulk"],
  ["保存站点设置", "Site settings saved"],
  ["修改站点设置", "Site settings edited"],
  ["更新站点设置", "Site settings updated"],
  ["更新会员注册设置", "Member registration settings updated"],
  ["更新站点图标", "Site icon updated"],
  ["恢复默认图标", "Default icon restored"],
  ["清理修改记录", "Change log cleared"],
  ["清理安全事件", "Security events cleared"],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shortenValue(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > 48 ? `${normalized.slice(0, 48)}…` : normalized;
}

function formatQuoteValue(value: unknown, { locale, t }: I18n): string {
  if (!Array.isArray(value) || value.length === 0) return t("无报价", "No quotes");

  return value.map((quote) => {
    if (!isRecord(quote)) return t("报价已更新", "Quote updated");
    const label = typeof quote.label === "string" ? displayTier(quote.label.trim(), locale) : "";
    const amount = typeof quote.amount === "string" || typeof quote.amount === "number"
      ? String(quote.amount)
      : t("待补充", "Pending");
    const unit = typeof quote.unitText === "string" && quote.unitText.trim()
      ? displayUnit(quote.unitText.trim(), locale)
      : "";
    const note = typeof quote.note === "string" ? shortenValue(quote.note) : "";
    return `${label ? `${label} ` : ""}${amount}${unit ? ` ${unit}` : ""}${note ? t(`（${note}）`, ` (${note})`) : ""}`;
  }).join(t("、", ", "));
}

function fieldValueLabel(field: string, value: string, { locale, t }: I18n): string {
  if (field === "binding") {
    if (value === "pending") return t("待审核", "Pending");
    if (value === "approved") return t("已批准", "Approved");
    if (value === "rejected") return t("已拒绝", "Rejected");
  }
  if (field === "serviceTypes" && (value === "coding" || value === "distillation")) {
    return serviceLabel(value, locale);
  }
  if (field === "collectionStatus" && (value === "unknown" || value === "collecting" || value === "paused" || value === "full")) {
    return statusLabel(value, locale);
  }
  if (field === "publicationStatus") {
    if (value === "draft") return t("草稿", "Draft");
    if (value === "published") return t("已上线", "Published");
    if (value === "archived") return t("已归档", "Archived");
  }
  if (field === "accountTags") return displayTier(value, locale);
  return value;
}

function formatChangeValue(field: string, value: unknown, i18n: I18n): string {
  const { t } = i18n;
  if (value === null || value === undefined || value === "") return t("空", "Empty");
  if (field === "quotes") return formatQuoteValue(value, i18n);
  if (typeof value === "boolean") return value ? t("开启", "On") : t("关闭", "Off");
  if (Array.isArray(value)) {
    return value.length === 0
      ? t("无", "None")
      : value.map((item) => fieldValueLabel(field, String(item), i18n)).join(t("、", ", "));
  }
  if (typeof value === "string") return shortenValue(fieldValueLabel(field, value, i18n));
  if (typeof value === "number") return String(value);
  return t("已设置", "Set");
}

function isEmptyChangeValue(value: unknown): boolean {
  return value === null || value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);
}

function formatChangeSummary(entry: Change, i18n: I18n): string {
  const { t } = i18n;
  if (entry.action === "清理修改记录" || entry.action === "清理安全事件") {
    const raw = entry.changes.clearedCount?.oldValue;
    const cleared = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
    return entry.action === "清理修改记录"
      ? t(`已清理 ${cleared} 条历史修改记录。`, `Cleared ${cleared} change log ${cleared === 1 ? "entry" : "entries"}.`)
      : t(`已清理 ${cleared} 条安全事件记录。`, `Cleared ${cleared} security event ${cleared === 1 ? "entry" : "entries"}.`);
  }
  if (entry.action === "更新站点图标" || entry.action === "恢复默认图标") {
    const key = Object.keys(entry.changes)[0];
    const icon = ICON_GROUPS.flatMap(group => group.items).find(item => item.key === key);
    if (icon) return t(icon.zh, icon.en);
  }
  if (entry.changes.station?.newValue === null) return t("删除了该号台。", "This platform was deleted.");

  const summaries = Object.entries(entry.changes)
    .filter(([field]) => field !== "station")
    .map(([field, change]) => {
      if (isEmptyChangeValue(change.oldValue) && isEmptyChangeValue(change.newValue)) {
        return null;
      }
      const labels = changeFieldLabels[field];
      const label = Array.isArray(labels) ? t(...labels) : field;
      const oldValue = formatChangeValue(field, change.oldValue, i18n);
      const newValue = formatChangeValue(field, change.newValue, i18n);
      return t(`${label}从“${oldValue}”改为“${newValue}”`, `${label} changed from “${oldValue}” to “${newValue}”`);
    })
    .filter((summary): summary is string => summary !== null);

  if (summaries.length === 0) return t("未记录具体变更。", "No change details recorded.");
  const visibleSummaries = summaries.slice(0, 4);
  const remainingCount = summaries.length - visibleSummaries.length;
  const remaining = remainingCount > 0
    ? t(`，另有${remainingCount}项变更`, `; ${remainingCount} more ${remainingCount === 1 ? "change" : "changes"}`)
    : "";
  return `${visibleSummaries.join(t("，", "; "))}${remaining}${t("。", ".")}`;
}

interface ChangesPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ChangesPage({ searchParams }: ChangesPageProps) {
  await requireAdminPage();
  const i18n = await getI18n();
  const { locale, t } = i18n;
  const [changes, params] = await Promise.all([getRecentChanges(100), searchParams]);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("修改记录", "Change log")}</h1>
            <p className={styles.muted}>{t("显示最近100次业务信息变更，时间为中国标准时间。", "The 100 most recent changes are shown in China Standard Time (UTC+8).")}</p>
          </div>
        </div>
        <section className={styles.card}>
          {changes.length === 0 ? (
            <p className={styles.muted}>{t("尚无修改记录。", "No changes yet.")}</p>
          ) : changes.map((entry) => (
            <article className={styles.changeRow} key={entry.id}>
              <time dateTime={entry.createdAt}>{dateFormat.format(new Date(entry.createdAt))}</time>
              <div>
                <strong>{entry.stationName === "站点设置" && entry.action.includes("站点设置")
                  ? t("站点设置", "Site settings")
                  : entry.stationName === "会员注册设置" && entry.action === "更新会员注册设置"
                    ? t("会员注册设置", "Member registration settings")
                    : entry.stationName === "站点图标" ? t("站点图标", "Site icons")
                      : entry.stationName === "修改记录" ? t("修改记录", "Change log")
                        : entry.stationName === "安全事件" ? t("安全事件", "Security events") : entry.stationName}</strong>
                {" · "}{t(entry.action, actionLabels.get(entry.action) ?? entry.action)}
                <p className={styles.changeSummary}>{formatChangeSummary(entry, i18n)}</p>
              </div>
              <span className={styles.muted}>{entry.actor === "管理员" ? t("管理员", "Administrator")
                : entry.actor === "系统" ? t("系统", "System") : entry.actor}</span>
            </article>
          ))}
        </section>
        <section id="clear-history" className={styles.card}>
          <h2>{t("清理历史修改记录", "Clear change log history")}</h2>
          {params.cleared === "changes" ? (
            <p role="status" className={styles.notice}>{t("已清理历史修改记录。", "Change log history cleared.")}</p>
          ) : params.clearError === "changes" && (
            <p role="alert" className={styles.error}>{t(
              "清理失败：管理员双重验证未通过。请确认已配置管理员 2FA，并输入当前未使用过的 6 位动态码。",
              "Could not clear history: admin two-factor verification failed. Make sure admin 2FA is configured and enter a current, unused 6-digit code.",
            )}</p>
          )}
          <p className={styles.muted}>{t(
            "清理将删除全部历史修改记录，仅保留一条本次清理的审计记录；不会改动号台、账单等业务数据。需要管理员双重验证。",
            "Clearing removes all change log history and keeps a single audit entry for this cleanup. Platforms, bills and other business data are not affected. Admin two-factor verification is required.",
          )}</p>
          <AdminActionForm action={clearChangeHistoryAction} scrollOnRedirect>
            <div className={styles.field}>
              <label htmlFor="clear-changes-code">{t("6 位验证器动态码", "6-digit authenticator code")}</label>
              <input className={styles.input} id="clear-changes-code" name="code" inputMode="numeric"
                pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required />
            </div>
            <div className={styles.actions}>
              <ConfirmSubmitButton className={styles.buttonDanger} confirmMessage={t(
                "确认清理全部历史修改记录？此操作不可撤销，清理后将只保留一条本次清理的审计记录。",
                "Clear all change log history? This cannot be undone. Only one audit entry for this cleanup will remain.",
              )}>
                {t("清理历史记录", "Clear history")}
              </ConfirmSubmitButton>
            </div>
          </AdminActionForm>
        </section>
      </div>
    </main>
  );
}
