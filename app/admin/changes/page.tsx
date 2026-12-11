import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { getRecentChanges } from "../../../lib/db";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";

export const metadata = { robots: { index: false, follow: false } };

const changeFieldLabels: Record<string, string> = {
  name: "名称",
  websiteUrl: "网址",
  platformTags: "平台",
  serviceTypes: "业务类型",
  modelTags: "模型标签",
  modelDescription: "模型说明",
  accountTags: "套餐标签",
  requirementText: "套餐",
  collectionStatus: "收量状态",
  publicationStatus: "发布状态",
  publicNote: "公开备注",
  internalNote: "内部备注",
  sourceText: "原始材料",
  isPinned: "置顶",
  instantSettlement: "随时结算",
  sortOrder: "排序",
  quotes: "报价",
  siteName: "站点名称",
  introduction: "站点介绍",
  announcement: "站点公告",
  cooperationText: "合作说明",
  channelUrl: "频道链接",
  contactUrl: "联系链接",
  siteUrl: "网站地址",
};

const changeValueLabels: Record<string, Record<string, string>> = {
  serviceTypes: { coding: "Coding", distillation: "蒸馏" },
  collectionStatus: {
    unknown: "待确认",
    collecting: "收量中",
    paused: "暂停收量",
    full: "已满",
  },
  publicationStatus: {
    draft: "草稿",
    published: "已上线",
    archived: "已归档",
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shortenValue(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > 48 ? `${normalized.slice(0, 48)}…` : normalized;
}

function formatQuoteValue(value: unknown): string {
  if (!Array.isArray(value) || value.length === 0) return "无报价";

  return value.map((quote) => {
    if (!isRecord(quote)) return "报价已更新";
    const label = typeof quote.label === "string" ? quote.label.trim() : "";
    const amount = typeof quote.amount === "string" || typeof quote.amount === "number"
      ? String(quote.amount)
      : "待补充";
    const unit = typeof quote.unitText === "string" && quote.unitText.trim()
      ? quote.unitText.trim()
      : "";
    const note = typeof quote.note === "string" && quote.note.trim()
      ? `（${shortenValue(quote.note)}）`
      : "";
    return `${label ? `${label} ` : ""}${amount}${unit ? ` ${unit}` : ""}${note}`;
  }).join("、");
}

function formatChangeValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "空";
  if (field === "quotes") return formatQuoteValue(value);
  if (typeof value === "boolean") return value ? "开启" : "关闭";
  if (Array.isArray(value)) {
    return value.length === 0
      ? "无"
      : value.map((item) => changeValueLabels[field]?.[String(item)] ?? String(item)).join("、");
  }
  if (typeof value === "string") {
    return shortenValue(changeValueLabels[field]?.[value] ?? value);
  }
  if (typeof value === "number") return String(value);
  return "已设置";
}

function isEmptyChangeValue(value: unknown): boolean {
  return value === null || value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);
}

function formatChangeSummary(entry: ReturnType<typeof getRecentChanges>[number]): string {
  if (entry.changes.station?.newValue === null) return "删除了该号台。";

  const summaries = Object.entries(entry.changes)
    .filter(([field]) => field !== "station")
    .map(([field, change]) => {
      if (isEmptyChangeValue(change.oldValue) && isEmptyChangeValue(change.newValue)) {
        return null;
      }
      const label = changeFieldLabels[field] ?? field;
      const oldValue = formatChangeValue(field, change.oldValue);
      const newValue = formatChangeValue(field, change.newValue);
      return `${label}从“${oldValue}”改为“${newValue}”`;
    })
    .filter((summary): summary is string => summary !== null);

  if (summaries.length === 0) return "未记录具体变更。";
  const visibleSummaries = summaries.slice(0, 4);
  const remainingCount = summaries.length - visibleSummaries.length;
  const remaining = remainingCount > 0 ? `，另有${remainingCount}项变更` : "";
  return `${visibleSummaries.join("，")}${remaining}。`;
}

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
                <p className={styles.changeSummary}>{formatChangeSummary(entry)}</p>
              </div>
              <span className={styles.muted}>{entry.actor}</span>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
