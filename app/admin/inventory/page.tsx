import Link from "next/link";
import { redirect } from "next/navigation";
import { hasAdminSession } from "../../../lib/auth";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getAdminInventory, getAllocationHistory, type InventoryStation } from "../../../lib/inventory";
import { listMembers } from "../../../lib/members";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { SelectDropdown } from "@/components/select-dropdown";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import { SettingsSubmitButton } from "../settings/submit-button";
import styles from "../admin.module.css";
import { saveInventoryAction } from "./actions";
import local from "./inventory.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface InventoryPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type ModeLabels = Record<InventoryStation["mode"], string>;

interface InventoryEditorProps {
  station: InventoryStation;
  modeLabels: ModeLabels;
  t: Awaited<ReturnType<typeof getI18n>>["t"];
}

function InventoryEditor({ station, modeLabels, t }: InventoryEditorProps) {
  return (
    <AdminActionForm key={`${station.id}:${station.revision}`} action={saveInventoryAction}>
      <input type="hidden" name="stationId" value={station.id} />
      <input type="hidden" name="revision" value={station.revision} />
      <div className={styles.tableHeading}>
        <div>
          <h2>{station.name} · {t("库存设置", "Inventory settings")}</h2>
          <p className={styles.muted}>
            {station.publicationStatus !== "published" && t("此号台尚未发布，设置开放后也不能领取。", "Members cannot claim seats on this unpublished platform, even if claims are open. ")}
            {t("暂停或仅保留历史时，不再分配新席位，已领记录仍可查看。", "In paused or history-only mode, no new seats are assigned. Past claims remain visible.")}
          </p>
        </div>
        <span className={styles.countPill}>{t("余量", "Available")} {station.available}</span>
      </div>
      <div className={styles.grid}>
        <div>
          <div className={styles.field}>
            <label htmlFor="inventory-mode">{t("领取模式", "Claim mode")}</label>
            <SelectDropdown
              id="inventory-mode"
              name="mode"
              ariaLabel={t("领取模式", "Claim mode")}
              defaultValue={station.mode}
              options={Object.entries(modeLabels).map(([mode, label]) => ({ value: mode, label }))}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-message">{t("公开说明（可选，最多 200 字）", "Public note (optional, up to 200 characters)")}</label>
            <textarea id="inventory-message" className={styles.textarea} name="message" defaultValue={station.message}
              maxLength={200} placeholder={t("例如：下批席位将于周五开放", "Example: More seats will be available on Friday")} />
          </div>
        </div>
        <div className={local.batch}>
          <div className={styles.field}>
            <label htmlFor="inventory-codes">{t("新增本站席位编号（留空不补货）", "Add site seat codes (leave blank to skip restocking)")}</label>
            <textarea id="inventory-codes" className={styles.textarea} name="codes" rows={5} maxLength={17000}
              autoComplete="off" spellCheck={false} placeholder={"SEAT-A01\nSEAT-A02"} aria-describedby="code-rules" />
            <span id="code-rules" className={styles.muted}>
              {t(
                "每行一个，最多 500 个。限 1–32 位英文字母、数字、连字符和下划线，至少包含一个字母或数字。全站编号不区分大小写，重复则整批不保存。",
                "Enter one code per line, up to 500 codes. Use 1–32 English letters, digits, hyphens or underscores, including at least one letter or digit. Codes must be unique across the site, regardless of case. Any duplicate prevents the entire batch from being saved.",
              )}
            </span>
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存库存设置", "Save inventory settings")}</SettingsSubmitButton>
        <strong className={local.warning}>{t("仅限本站自有的非秘密席位编号。禁止填写密码、外站账号或密钥。", "Only enter non-confidential seat codes issued by this site. Do not enter passwords, third-party accounts or secret keys.")}</strong>
      </div>
    </AdminActionForm>
  );
}

export default async function InventoryPage({ searchParams }: InventoryPageProps) {
  const adminPath = await getRequestAdminPath();
  if (!(await hasAdminSession())) redirect(adminPath + "/login");
  const { locale, t } = await getI18n();
  const modeLabels: ModeLabels = {
    open: t("开放领取", "Open"),
    paused: t("暂停领取", "Paused"),
    legacy: t("仅保留历史", "History only"),
  };
  const publicationLabels: Record<InventoryStation["publicationStatus"], string> = {
    published: t("已发布", "Published"),
    draft: t("草稿", "Draft"),
    archived: t("已归档", "Archived"),
  };
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });

  const path = adminPath + "/inventory";
  const params = await searchParams;
  const page = typeof params.page === "string" && /^[1-9]\d{0,7}$/.test(params.page) ? Number(params.page) : 1;
  const [stations, { records, hasMore }] = await Promise.all([getAdminInventory(), getAllocationHistory(page)]);
  const selected = stations.find((station) => station.id === params.station);
  const publicStock = stations.reduce((sum, station) => sum + (station.publicationStatus === "published" ? station.available : 0), 0);
  const members = new Map(records.length ? (await listMembers()).map((member) => [member.id, member.name] as const) : []);
  const error = typeof params.error === "string" && params.error.slice(0, 120);
  const added = typeof params.added === "string" && /^\d{1,3}$/.test(params.added) ? Number(params.added) : null;

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("席位库存", "Seat inventory")}</h1>
            <p className={styles.muted}>{t(
              "每位会员每台限领一个。仅已发布、开放领取且有余量的号台可分配，与收量状态无关。",
              "Each member can claim one seat per platform. Only published platforms with open claims and available seats can assign seats, regardless of intake status.",
            )}</p>
          </div>
          <a href="#allocations" className={styles.buttonSecondary}>{t("查看分配记录", "View allocation history")}</a>
        </div>

        <div id="inventory-editor" className={local.anchor}>
          {error && <p className={styles.error} role="alert">{localizeMessage(error, locale)}</p>}
          {selected && !error && added !== null && (
            <p className={styles.notice} role="status">
              {t(`${selected.name} 的库存设置已保存。`, `Inventory settings saved for ${selected.name}.`)}
              {added > 0 && t(`已新增 ${added} 个席位。`, ` Added ${added} ${added === 1 ? "seat" : "seats"}.`)}
            </p>
          )}
          {selected && <section className={styles.card}><InventoryEditor station={selected} modeLabels={modeLabels} t={t} /></section>}
        </div>

        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("各台余量", "Available seats by platform")}</h2>
              <p className={styles.muted}>{t("余量包含暂停领取的未分配席位。点击「管理」调整模式、说明或批量补货。", "Counts include unassigned seats on paused platforms. Select Manage to change the mode, edit the note or add seats in bulk.")}</p>
            </div>
            <span className={styles.countPill}>{t("已发布台余量", "Available on published platforms:")} {publicStock}</span>
          </div>
          {stations.length === 0 && <p className={styles.muted}>{t("暂无号台，请先在号台管理中新增。", "No platforms yet. Add one in Platform management first.")}</p>}
          {stations.map((station) => (
            <div key={station.id} className={local.row}>
              <div className={local.name}>
                <strong>{station.name}</strong>
                <span className={`${styles.status} ${styles[`publication${station.publicationStatus}`]}`}>
                  {publicationLabels[station.publicationStatus]}
                </span>
              </div>
              <span className={local.mode}>{modeLabels[station.mode]}</span>
              <span className={local.stock}>{t("剩余", "Available")} <strong>{station.available}</strong></span>
              <span className={local.time}>
                {station.updatedAt ? <time dateTime={station.updatedAt}>{t("更新于", "Updated")} {dateFormat.format(new Date(station.updatedAt))}</time> : t("未设置", "Not set")}
              </span>
              <Link className={local.manage} href={`${path}?station=${encodeURIComponent(station.id)}#inventory-editor`}
                prefetch={false} aria-label={t(`管理 ${station.name} 库存`, `Manage inventory for ${station.name}`)} aria-current={selected?.id === station.id ? "true" : undefined}>
                {t("管理", "Manage")}
              </Link>
            </div>
          ))}
        </section>

        <section className={`${styles.card} ${local.anchor}`} id="allocations">
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("分配记录", "Allocation history")}</h2>
              <p className={styles.muted}>{t("按领取时间倒序，每页 50 条，时间均为北京时间。号台名称以领取时为准。", "Most recent claims first, 50 per page. All times are in Beijing time. Platform names are shown as they were at the time of each claim.")}</p>
            </div>
            <span className={styles.countPill}>{t(`第 ${page} 页`, `Page ${page}`)}</span>
          </div>
          {records.length === 0 ? <p className={styles.muted}>{t("本页暂无分配记录。", "No allocations on this page.")}</p> : (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.history}`} aria-label={t("席位分配记录", "Seat allocation history")}>
                <thead>
                  <tr>
                    <th>{t("领取时间", "Claimed at")}</th><th>{t("号台", "Platform")}</th><th>{t("席位编号", "Seat code")}</th>
                    <th>{t("会员名称", "Member name")}</th><th>{t("会员 ID", "Member ID")}</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id}>
                      <td><time dateTime={record.claimedAt}>{dateFormat.format(new Date(record.claimedAt))}</time></td>
                      <td>{record.stationName}</td>
                      <td><code>{record.code}</code></td>
                      <td>{members.get(record.memberId) ?? "—"}</td>
                      <td>{record.memberId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(page > 1 || hasMore) && (
            <nav className={styles.actions} aria-label={t("分配记录分页", "Allocation history pagination")}>
              {page > 1 && <Link className={styles.buttonSecondary} href={`${path}?page=${page - 1}#allocations`}>{t("上一页", "Previous")}</Link>}
              {hasMore && <Link className={styles.buttonSecondary} href={`${path}?page=${page + 1}#allocations`}>{t("下一页", "Next")}</Link>}
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}
