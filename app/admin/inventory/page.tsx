import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-access";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getAdminInventory, getAllocationHistory, listClaimedSeats, type InventoryStation } from "../../../lib/inventory";
import { getWithdrawalDailyLimit } from "@/lib/withdrawal-daily-limit";
import { listMembers } from "../../../lib/members";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { SelectDropdown } from "@/components/select-dropdown";
import { AdminActionForm } from "../admin-action-form";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import { SettingsSubmitButton } from "../settings/submit-button";
import { ConfirmSubmitButton } from "../stations/confirm-submit-button";
import styles from "../admin.module.css";
import { releaseSeatAction, saveInventoryAction } from "./actions";
import { AvailableSeats } from "./available-seats";
import { InventoryDialog } from "./inventory-dialog";
import { inventoryTab, inventoryTabHref } from "./tabs";
import local from "./inventory.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface InventoryPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type ModeLabels = Record<InventoryStation["mode"], string>;

interface InventoryEditorProps {
  station: InventoryStation;
  modeLabels: ModeLabels;
  autoStatus: string;
  defaultWithdrawalLimit: number;
  t: Awaited<ReturnType<typeof getI18n>>["t"];
}

function InventoryEditor({ station, modeLabels, autoStatus, defaultWithdrawalLimit, t }: InventoryEditorProps) {
  return (
    <AdminActionForm key={`${station.id}:${station.revision}`} action={saveInventoryAction}>
      <input type="hidden" name="stationId" value={station.id} />
      <input type="hidden" name="revision" value={station.revision} />
      <div className={styles.tableHeading}>
        <div>
          <p className={styles.muted}>
            {station.publicationStatus !== "published" && t("此号台尚未发布，设置开放后也不能领取。", "Members cannot claim seats on this unpublished platform, even if claims are open. ")}
            {t("暂停或仅保留历史时，不再分配新账号，已领记录仍可查看。", "In paused or history-only mode, no new seats are assigned. Past claims remain visible.")}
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
            <label className={local.autoToggle} htmlFor="inventory-withdrawal-enabled">
              <input id="inventory-withdrawal-enabled" type="checkbox" name="withdrawalEnabled" value="1"
                defaultChecked={station.withdrawalEnabled} />
              <span>{t("开启站内提现", "Enable platform withdrawals")}</span>
            </label>
            <span className={local.hint}>{t(
              "关闭后，会员不能在本站为这个号台提交提现申请，只能前往供应商自己的系统提现。默认开启。",
              "When off, members cannot submit platform-side withdrawal requests for this platform and must withdraw through the supplier’s own system. On by default.",
            )}</span>
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-withdrawal-daily-limit">{t("每日提现申请次数（可选）", "Daily withdrawal requests (optional)")}</label>
            <input id="inventory-withdrawal-daily-limit" className={styles.input} type="number" name="withdrawalDailyLimit"
              min={1} max={99} step={1} inputMode="numeric" defaultValue={station.withdrawalDailyLimit ?? ""}
              placeholder={t(`默认 ${defaultWithdrawalLimit} 次`, `Default ${defaultWithdrawalLimit}`)} />
            <span className={local.hint}>{t(
              `每位会员在这个号台每天最多可提交的提现申请次数（1–99）。留空则使用「系统设置」中的全局默认次数（当前 ${defaultWithdrawalLimit} 次）。每个号台单独计算，互不影响。`,
              `Maximum withdrawal requests each member can submit per day for this platform (1–99). Leave blank to use the global default on System Settings (currently ${defaultWithdrawalLimit}). Each platform is counted separately.`,
            )}</span>
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-message">{t("公开说明（可选，最多 200 字）", "Public note (optional, up to 200 characters)")}</label>
            <textarea id="inventory-message" className={styles.textarea} name="message" defaultValue={station.message}
              maxLength={200} placeholder={t("例如：下批账号将于周五开放", "Example: More seats will be available on Friday")} />
          </div>
        </div>
        <div className={local.batch}>
          <div className={styles.field}>
            <div className={local.codeHeading}>
              <label htmlFor="inventory-codes">{t("新增子账号", "Add subaccounts")}</label>
              <strong id="code-warning" className={local.warning}>
                {t("账号和密码会加密保存，仅分配给领取会员", "Credentials are encrypted and shown only to the member who claims them")}
              </strong>
            </div>
            <div className={styles.field}>
              <label htmlFor="inventory-credential-provider">{t("子账号平台", "Subaccount platform")}</label>
              <SelectDropdown
                id="inventory-credential-provider"
                name="credentialProvider"
                ariaLabel={t("子账号平台", "Subaccount platform")}
                defaultValue="apihub"
                options={[
                  { value: "apihub", label: "APIHub" },
                  { value: "hotkey", label: "Hotkey" },
                  { value: "oai", label: "OAI" },
                  { value: "8088", label: "8088" },
                  { value: "xlink", label: "Xlink" },
                  { value: "lk999", label: "lk999" },
                ]}
              />
            </div>
            <span id="code-format" className={local.hint}>
              {t("每行一个子账号，格式为 账号|密码，例如 aaa01|gajfoaifafa。请选择对应平台，留空不补货。", "One subaccount per line in username|password format, such as aaa01|gajfoaifafa. Pick the matching platform. Leave blank to skip restocking.")}
            </span>
            <textarea id="inventory-codes" className={styles.textarea} name="codes" rows={4} maxLength={200000}
              autoComplete="off" spellCheck={false} placeholder={"aaa01|password01\naaa02|password02"}
              aria-describedby="code-warning code-format code-rules code-binding" />
            <span id="code-rules" className={local.hint}>
              {t(
                "每批最多 500 个。账号限 1–128 位英文字母、数字、连字符或下划线，密码最多 256 位。账号全站查重，不区分大小写，重复则整批不保存。",
                "Up to 500 accounts per batch. Usernames must be 1–128 English letters, digits, hyphens or underscores. Passwords can contain up to 256 characters. Usernames are checked across the site regardless of case, and a duplicate rejects the entire batch.",
              )}
            </span>
          </div>
        </div>
      </div>
      <div className={local.auto}>
        <div className={local.autoHeading}>
          <label className={local.autoToggle} htmlFor="inventory-auto-enabled">
            <input id="inventory-auto-enabled" type="checkbox" name="autoEnabled" value="1"
              defaultChecked={station.autoProvision.enabled} />
            <span>{t("自动开号（单批）", "Automatic provisioning (single batch)")}</span>
          </label>
          <span className={local.hint}>{t("仅在该号台领取模式为「开放领取」时运行。按所选平台使用「供应商」页保存的 G1、APIHub、袋鼠总供货商、Supper、TMD、NonoAPI、量序、Hotkey、OAI、8088、Xlink 或 lk999 总供货商账号，自动创建子账号直到可领取账号达到设定数量，本批随即自动停止；之后会员领取不会再次自动补号。需要再开一批时可重新勾选并保存。", "Runs only when this platform’s claim mode is Open. Uses the saved G1, APIHub, Kangaroo, Supper, TMD, NonoAPI, Liangxu, Hotkey, OAI, 8088, Xlink or lk999 supplier credentials on the Suppliers page to create subaccounts until claimable stock reaches the target, then stops this batch. Later claims do not trigger more accounts. Re-enable and save to start another batch.")}</span>
        </div>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="inventory-auto-provider">{t("自动开号平台", "Provisioning platform")}</label>
            <SelectDropdown
              id="inventory-auto-provider"
              name="autoProvider"
              ariaLabel={t("自动开号平台", "Provisioning platform")}
              defaultValue={station.autoProvision.provider}
              options={[
                { value: "g1", label: t("G1 平台", "G1 platform") },
                { value: "apihub", label: "APIHub" },
                { value: "kangaroo", label: t("袋鼠总供货商", "Kangaroo supplier") },
                { value: "supper", label: t("Supper 总供应商", "Supper supplier") },
                { value: "tmd", label: t("TMD 总供应商", "TMD supplier") },
                { value: "nonoapi", label: t("NonoAPI 总供应商", "NonoAPI supplier") },
                { value: "bykey", label: t("量序云", "Liangxu") },
                { value: "hotkey", label: t("Hotkey 总供应商", "Hotkey supplier") },
                { value: "oai", label: t("OAI 总供应商", "OAI supplier") },
                { value: "8088", label: t("8088 总供货商", "8088 supplier") },
                { value: "xlink", label: t("Xlink 总供应商", "Xlink supplier") },
                { value: "lk999", label: t("lk999 总供应商", "lk999 supplier") },
              ]}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-auto-target">{t("本批目标可领取账号数", "Target claimable accounts for this batch")}</label>
            <input id="inventory-auto-target" className={styles.input} type="number" name="autoTarget"
              min={0} max={500} step={1} inputMode="numeric" defaultValue={station.autoProvision.targetStock}
              aria-describedby="inventory-auto-status inventory-auto-prefix" />
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-auto-prefix">{t("子账号前缀", "Subaccount prefix")}</label>
            <input id="inventory-auto-prefix" className={styles.input} type="text" name="autoPrefix"
              maxLength={16} pattern="[A-Za-z][A-Za-z0-9_-]{0,15}" required
              defaultValue={station.autoProvision.usernamePrefix || (station.autoProvision.provider === "apihub" ? "apihub" : station.autoProvision.provider === "kangaroo" ? "dsmt" : station.autoProvision.provider === "supper" ? "supper" : station.autoProvision.provider === "tmd" ? "tmd" : station.autoProvision.provider === "nonoapi" ? "nono" : station.autoProvision.provider === "bykey" ? "bykey" : station.autoProvision.provider === "hotkey" ? "hotkey" : station.autoProvision.provider === "oai" ? "oai" : station.autoProvision.provider === "8088" ? "8088" : station.autoProvision.provider === "xlink" ? "xlink" : station.autoProvision.provider === "lk999" ? "lk999" : "xgzzs")}
              aria-describedby="inventory-auto-prefix-hint" />
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-auto-gas-rate">{t("AS（Google AI Studio）结算比例 %", "AS (Google AI Studio) settlement rate %")}</label>
            <input id="inventory-auto-gas-rate" className={styles.input} type="number" name="autoGasRate"
              min={0} max={100} step={1} inputMode="numeric" defaultValue={station.autoProvision.gasRate}
              aria-describedby="inventory-auto-rate-hint" />
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-auto-gcp-rate">{t("GCP（Vertex 3系）结算比例 %", "GCP (Vertex series 3) settlement rate %")}</label>
            <input id="inventory-auto-gcp-rate" className={styles.input} type="number" name="autoGcpRate"
              min={0} max={100} step={1} inputMode="numeric" defaultValue={station.autoProvision.gcpRate}
              aria-describedby="inventory-auto-rate-hint" />
          </div>
        </div>
        <p id="inventory-auto-rate-hint" className={local.hint}>{t("仅 NonoAPI 自动开号使用：新创建的子账号会启用 Google AI Studio 与 GCP Vertex 3系权限，并按这里的比例设置结算比例（默认 76% 和 34%）。", "Used only by NonoAPI provisioning: new subaccounts get Google AI Studio and GCP Vertex series 3 access with the settlement rates set here (defaults 76% and 34%).")}</p>
        <p id="inventory-auto-prefix-hint" className={local.hint}>{t("子账号按「前缀 + 001」开始顺序递增（例如 xgzzs001、xgzzs002）；密码由系统随机生成（量序为 16 位，其余平台为 12 位）。", "Subaccounts are numbered sequentially from prefix + 001 (for example xgzzs001, xgzzs002). Passwords are randomly generated (16 characters for Liangxu, 12 for other platforms).")}</p>
        <p id="inventory-auto-status" className={local.hint}>{autoStatus}</p>
      </div>
      <div className={styles.actions}>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存库存设置", "Save inventory settings")}</SettingsSubmitButton>
        <span id="code-binding" className={local.hint}>
          {t(
            "领取成功后会自动关联到会员账号，并在领号页和「我的账号」显示登录信息。",
            "After a successful claim, the account is linked automatically and its login details appear on Claim a Seat and My Account.",
          )}
        </span>
      </div>
      <AvailableSeats stationId={station.id} available={station.available} />
    </AdminActionForm>
  );
}

function autoStatusText(
  auto: InventoryStation["autoProvision"],
  mode: InventoryStation["mode"],
  t: Awaited<ReturnType<typeof getI18n>>["t"],
  formatDate: Intl.DateTimeFormat,
): string {
  const apiHub = auto.provider === "apihub";
  const kangaroo = auto.provider === "kangaroo";
  const supper = auto.provider === "supper";
  const tmd = auto.provider === "tmd";
  const nonoapi = auto.provider === "nonoapi";
  const bykey = auto.provider === "bykey";
  const hotkey = auto.provider === "hotkey";
  const oai = auto.provider === "oai";
  const g8088 = auto.provider === "8088";
  const xlink = auto.provider === "xlink";
  const lk999 = auto.provider === "lk999";
  const errorText: Record<string, [string, string]> = apiHub ? {
    auth: ["APIHub 平台账号或密码不正确，请到「供应商」页更新。", "The APIHub platform account or password is incorrect. Update it on the Suppliers page."],
    credentials: ["APIHub 平台账号配置无效，请到「供应商」页更新。", "The saved APIHub credentials are invalid. Update them on the Suppliers page."],
    invalidUsername: ["APIHub 平台账号配置无效，请到「供应商」页更新。", "The saved APIHub credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["APIHub 平台账号配置无效，请到「供应商」页更新。", "The saved APIHub credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 APIHub 账号没有创建子账号的权限（需要组织管理员）。", "This APIHub account is not allowed to create subaccounts (an organization administrator is required)."],
    organization: ["无法确定 APIHub 可用的组织，请检查组织状态。", "No active APIHub organization could be selected. Check the organization status."],
    verification: ["APIHub 要求完成人机验证，请先在「供应商」页配置有效的验证 Cookie。", "APIHub requires verification. Configure a valid verification cookie on the Suppliers page first."],
    rateLimited: ["APIHub 平台请求过于频繁，稍后会自动重试。", "APIHub is rate-limiting requests. It will retry automatically."],
    rejected: ["APIHub 拒绝了本次创建子账号请求。", "APIHub rejected the subaccount creation request."],
  } : kangaroo ? {
    auth: ["袋鼠总供货商账号或密码不正确，请到「供应商」页更新。", "The Kangaroo supplier account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["袋鼠总供货商账号配置无效，请到「供应商」页更新。", "The saved Kangaroo supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["袋鼠总供货商账号配置无效，请到「供应商」页更新。", "The saved Kangaroo supplier credentials are invalid. Update them on the Suppliers page."],
    paused: ["袋鼠总供货商已暂停开通子供应商，请稍后再试或检查上游设置。", "The Kangaroo supplier has paused onboarding sub-suppliers. Try again later or check upstream settings."],
    rateLimited: ["袋鼠总供货商请求过于频繁，稍后会自动重试。", "The Kangaroo supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["袋鼠总供货商拒绝了本次创建子账号请求。", "The Kangaroo supplier rejected the subaccount creation request."],
    conflict: ["袋鼠总供货商提示子账号已存在，稍后会自动重试。", "The Kangaroo supplier reported the subaccount already exists; it will retry automatically."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : supper ? {
    auth: ["Supper 总供应商账号或密码不正确，请到「供应商」页更新。", "The Supper supplier account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["Supper 总供应商账号配置无效，请到「供应商」页更新。", "The saved Supper supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["Supper 总供应商账号配置无效，请到「供应商」页更新。", "The saved Supper supplier credentials are invalid. Update them on the Suppliers page."],
    rateLimited: ["Supper 总供应商请求过于频繁，稍后会自动重试。", "The Supper supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["Supper 总供应商拒绝了本次创建子账号请求。", "The Supper supplier rejected the subaccount creation request."],
    conflict: ["Supper 总供应商提示子账号已存在，稍后会自动重试。", "The Supper supplier reported the subaccount already exists; it will retry automatically."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : tmd ? {
    auth: ["TMD 总供应商账号或密码不正确，请到「供应商」页更新。", "The TMD supplier account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["TMD 总供应商账号配置无效，请到「供应商」页更新。", "The saved TMD supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["TMD 总供应商账号配置无效，请到「供应商」页更新。", "The saved TMD supplier credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 TMD 账号没有创建子账号的权限。", "This TMD account is not allowed to create subaccounts."],
    rateLimited: ["TMD 总供应商请求过于频繁，稍后会自动重试。", "The TMD supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["TMD 总供应商拒绝了本次创建子账号请求。", "The TMD supplier rejected the subaccount creation request."],
    conflict: ["TMD 总供应商提示子账号已存在，稍后会自动重试。", "The TMD supplier reported the subaccount already exists; it will retry automatically."],
    unavailable: ["暂时无法连接 TMD 总供应商，稍后会自动重试。", "The TMD supplier could not be reached; it will retry automatically."],
    invalidResponse: ["TMD 总供应商返回的数据不完整，稍后会自动重试。", "The TMD supplier returned incomplete data; it will retry automatically."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : nonoapi ? {
    auth: ["NonoAPI 总供应商账号或密码不正确，请到「供应商」页更新。", "The NonoAPI supplier account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["NonoAPI 总供应商账号配置无效，请到「供应商」页更新。", "The saved NonoAPI supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["NonoAPI 总供应商账号配置无效，请到「供应商」页更新。", "The saved NonoAPI supplier credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 NonoAPI 账号没有创建子账号的权限。", "This NonoAPI account is not allowed to create subaccounts."],
    rateLimited: ["NonoAPI 总供应商请求过于频繁，稍后会自动重试。", "The NonoAPI supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["NonoAPI 总供应商拒绝了本次创建子账号请求。", "The NonoAPI supplier rejected the subaccount creation request."],
    conflict: ["NonoAPI 总供应商提示子账号已存在，稍后会自动重试。", "The NonoAPI supplier reported the subaccount already exists; it will retry automatically."],
    unavailable: ["暂时无法连接 NonoAPI 总供应商，稍后会自动重试。", "The NonoAPI supplier could not be reached; it will retry automatically."],
    invalidResponse: ["NonoAPI 总供应商返回的数据不完整，稍后会自动重试。", "The NonoAPI supplier returned incomplete data; it will retry automatically."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : hotkey ? {
    auth: ["Hotkey 总供应商账号或密码不正确，请到「供应商」页更新。", "The Hotkey supplier account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["Hotkey 总供应商账号配置无效，请到「供应商」页更新。", "The saved Hotkey supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["Hotkey 总供应商账号配置无效，请到「供应商」页更新。", "The saved Hotkey supplier credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 Hotkey 账号没有创建子账号的权限。", "This Hotkey account is not allowed to create subaccounts."],
    rateLimited: ["Hotkey 总供应商请求过于频繁，稍后会自动重试。", "Hotkey is rate-limiting requests. It will retry automatically."],
    rejected: ["Hotkey 总供应商拒绝了本次创建子账号请求。", "Hotkey rejected the subaccount creation request."],
    conflict: ["Hotkey 总供应商提示子账号已存在，稍后会自动重试。", "Hotkey reported the subaccount already exists; it will retry automatically."],
    timeout: ["Hotkey 请求超时，稍后会自动重试。", "The Hotkey request timed out; it will retry automatically."],
    network: ["无法连接 Hotkey 服务器，稍后会自动重试。", "Could not connect to Hotkey; it will retry automatically."],
    upstream: ["Hotkey 上游接口返回异常，稍后会自动重试。", "Hotkey returned an upstream error; it will retry automatically."],
    unavailable: ["暂时无法连接 Hotkey，稍后会自动重试。", "Hotkey could not be reached; it will retry automatically."],
    invalidResponse: ["Hotkey 返回的数据不完整，稍后会自动重试。", "Hotkey returned incomplete data; it will retry automatically."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : g8088 ? {
    auth: ["8088 总供货商账号或密码不正确，请到「供应商」页更新。", "The 8088 supplier account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["8088 总供货商账号配置无效，请到「供应商」页更新。", "The saved 8088 supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["8088 总供货商账号配置无效，请到「供应商」页更新。", "The saved 8088 supplier credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 8088 账号没有创建成员账号的权限。", "This 8088 account is not allowed to create member accounts."],
    rateLimited: ["8088 总供货商请求过于频繁，稍后会自动重试。", "The 8088 supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["8088 总供货商拒绝了本次创建成员账号请求。", "The 8088 supplier rejected the member account creation request."],
    conflict: ["8088 总供货商提示成员账号已存在，稍后会自动重试。", "The 8088 supplier reported the member account already exists; it will retry automatically."],
    timeout: ["8088 请求超时，稍后会自动重试。", "The 8088 request timed out; it will retry automatically."],
    network: ["无法连接 8088 服务器，稍后会自动重试。", "Could not connect to the 8088 server; it will retry automatically."],
    upstream: ["8088 上游接口返回异常，稍后会自动重试。", "8088 returned an upstream error; it will retry automatically."],
    unavailable: ["暂时无法连接 8088，稍后会自动重试。", "8088 could not be reached; it will retry automatically."],
    invalidResponse: ["8088 返回的数据不完整，稍后会自动重试。", "8088 returned incomplete data; it will retry automatically."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : xlink ? {
    auth: ["Xlink 总供应商账号或密码不正确，请到「供应商」页更新。", "The Xlink supplier account or password is incorrect. Update it on the Suppliers page."],
    session: ["Xlink 登录成功但会话校验失败，稍后会自动重试。", "Xlink sign-in succeeded but the session check failed; it will retry automatically."],
    invalidUsername: ["Xlink 总供应商账号配置无效，请到「供应商」页更新。", "The saved Xlink supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["Xlink 总供应商账号配置无效，请到「供应商」页更新。", "The saved Xlink supplier credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 Xlink 账号没有创建下级账号的权限。", "This Xlink account is not allowed to create child accounts."],
    rateLimited: ["Xlink 总供应商请求过于频繁，稍后会自动重试。", "The Xlink supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["Xlink 总供应商拒绝了本次创建下级账号请求。", "The Xlink supplier rejected the child account creation request."],
    conflict: ["Xlink 总供应商提示下级账号已存在，稍后会自动重试。", "The Xlink supplier reported the child account already exists; it will retry automatically."],
    timeout: ["Xlink 请求超时，稍后会自动重试。", "The Xlink request timed out; it will retry automatically."],
    network: ["无法连接 Xlink 服务器，稍后会自动重试。", "Could not connect to the Xlink server; it will retry automatically."],
    upstream: ["Xlink 上游接口返回异常，稍后会自动重试。", "Xlink returned an upstream error; it will retry automatically."],
    unavailable: ["暂时无法连接 Xlink，稍后会自动重试。", "Xlink could not be reached; it will retry automatically."],
    invalidResponse: ["Xlink 返回的数据不完整，稍后会自动重试。", "Xlink returned incomplete data; it will retry automatically."],
    captchaRequired: ["Xlink 登录要求人机验证，请先在「供应商」页配置 YesCaptcha。", "Xlink sign-in requires verification. Configure YesCaptcha first."],
    captcha_not_configured: ["Xlink 登录要求人机验证，请先在「供应商」页配置 YesCaptcha。", "Xlink sign-in requires verification. Configure YesCaptcha first."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : lk999 ? {
    auth: ["lk999 总供应商账号或密码不正确，请到「供应商」页更新。", "The lk999 supplier account or password is incorrect. Update it on the Suppliers page."],
    session: ["lk999 登录成功但会话校验失败，稍后会自动重试。", "lk999 sign-in succeeded but the session check failed; it will retry automatically."],
    invalidUsername: ["lk999 总供应商账号配置无效，请到「供应商」页更新。", "The saved lk999 supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["lk999 总供应商账号配置无效，请到「供应商」页更新。", "The saved lk999 supplier credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 lk999 账号没有创建下级账号的权限。", "This lk999 account is not allowed to create sub-accounts."],
    rateLimited: ["lk999 总供应商请求过于频繁，稍后会自动重试。", "The lk999 supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["lk999 总供应商拒绝了本次创建下级账号请求。", "The lk999 supplier rejected the sub-account creation request."],
    conflict: ["lk999 总供应商提示下级账号已存在，稍后会自动重试。", "The lk999 supplier reported the sub-account already exists; it will retry automatically."],
    timeout: ["lk999 请求超时，稍后会自动重试。", "The lk999 request timed out; it will retry automatically."],
    network: ["无法连接 lk999 服务器，稍后会自动重试。", "Could not connect to the lk999 server; it will retry automatically."],
    upstream: ["lk999 上游接口返回异常，稍后会自动重试。", "lk999 returned an upstream error; it will retry automatically."],
    unavailable: ["暂时无法连接 lk999，稍后会自动重试。", "lk999 could not be reached; it will retry automatically."],
    invalidResponse: ["lk999 返回的数据不完整，稍后会自动重试。", "lk999 returned incomplete data; it will retry automatically."],
    captchaRequired: ["lk999 登录要求人机验证，请先在「供应商」页配置 YesCaptcha。", "lk999 sign-in requires verification. Configure YesCaptcha first."],
    captcha_not_configured: ["lk999 登录要求人机验证，请先在「供应商」页配置 YesCaptcha。", "lk999 sign-in requires verification. Configure YesCaptcha first."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : oai ? {
    auth: ["OAI 总供应商账号或密码不正确，请到「供应商」页更新。", "The OAI supplier account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["OAI 总供应商账号配置无效，请到「供应商」页更新。", "The saved OAI supplier credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["OAI 总供应商账号配置无效，请到「供应商」页更新。", "The saved OAI supplier credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前 OAI 账号没有创建成员账号的权限。", "This OAI account is not allowed to create member accounts."],
    rateLimited: ["OAI 总供应商请求过于频繁，稍后会自动重试。", "The OAI supplier is rate-limiting requests. It will retry automatically."],
    rejected: ["OAI 总供应商拒绝了本次创建成员账号请求。", "The OAI supplier rejected the member account creation request."],
    conflict: ["OAI 总供应商提示成员账号已存在，稍后会自动重试。", "The OAI supplier reported the member account already exists; it will retry automatically."],
    timeout: ["OAI 请求超时，稍后会自动重试。", "The OAI request timed out; it will retry automatically."],
    network: ["无法连接 OAI 服务器，稍后会自动重试。", "Could not connect to the OAI server; it will retry automatically."],
    upstream: ["OAI 上游接口返回异常，稍后会自动重试。", "OAI returned an upstream error; it will retry automatically."],
    unavailable: ["暂时无法连接 OAI，稍后会自动重试。", "OAI could not be reached; it will retry automatically."],
    invalidResponse: ["OAI 返回的数据不完整，稍后会自动重试。", "OAI returned incomplete data; it will retry automatically."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : bykey ? {
    auth: ["量序云账号或密码不正确，请到「供应商」页更新。", "The Liangxu account or password is incorrect. Update it on the Suppliers page."],
    invalidUsername: ["量序云账号配置无效，请到「供应商」页更新。", "The saved Liangxu credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["量序云账号配置无效，请到「供应商」页更新。", "The saved Liangxu credentials are invalid. Update them on the Suppliers page."],
    forbidden: ["当前量序云账号没有创建团队成员的权限。", "This Liangxu account is not allowed to create team members."],
    captcha_not_configured: ["量序云要求 Cloudflare 验证，请先在「系统设置」页配置 YesCaptcha。", "Liangxu requires Cloudflare verification. Configure YesCaptcha in System Settings first."],
    captcha_config: ["YesCaptcha 密钥无效、已过期或被限制。", "The YesCaptcha key is invalid, expired or restricted."],
    captcha_balance: ["YesCaptcha 余额或额度不足。", "The YesCaptcha balance or quota is insufficient."],
    captcha_proxy: ["YesCaptcha 过盾代理不可用，请检查过盾配置。", "The YesCaptcha proxy is unavailable. Check the clearance configuration."],
    captcha_challenge: ["Cloudflare 过盾失败，稍后会自动重试。", "Cloudflare clearance failed; it will retry automatically."],
    captcha_timeout: ["Cloudflare 过盾超时，稍后会自动重试。", "Cloudflare clearance timed out; it will retry automatically."],
    captcha_unavailable: ["YesCaptcha 服务暂时不可用，稍后会自动重试。", "YesCaptcha is temporarily unavailable; it will retry automatically."],
    captcha_invalidResponse: ["YesCaptcha 返回的数据不完整，稍后会自动重试。", "YesCaptcha returned incomplete data; it will retry automatically."],
    challenge: ["量序云要求 Cloudflare 验证，稍后会自动重试。", "Liangxu requires Cloudflare verification; it will retry automatically."],
    captchaRequired: ["量序云登录要求图形验证码，稍后会自动重试。", "Liangxu requires a CAPTCHA for login; it will retry automatically."],
    rateLimit: ["量序云请求过于频繁，稍后会自动重试。", "Liangxu is rate-limiting requests. It will retry automatically."],
    conflict: ["量序云提示账号已存在，稍后会自动重试。", "Liangxu reported the account already exists; it will retry automatically."],
    rejected: ["量序云拒绝了本次创建账号请求。", "Liangxu rejected the account creation request."],
    proxy: ["量序云代理连接失败，请检查过盾代理配置。", "The Liangxu proxy connection failed. Check the clearance proxy configuration."],
    timeout: ["量序云请求超时，稍后会自动重试。", "The Liangxu request timed out; it will retry automatically."],
    network: ["无法连接量序云服务器，稍后会自动重试。", "Could not connect to Liangxu; it will retry automatically."],
    session: ["量序云登录后未返回会话，稍后会自动重试。", "Liangxu did not return a session after login; it will retry automatically."],
    upstream: ["量序云上游接口返回异常，稍后会自动重试。", "Liangxu returned an upstream error; it will retry automatically."],
    unavailable: ["暂时无法连接量序云，稍后会自动重试。", "Liangxu could not be reached; it will retry automatically."],
    invalidResponse: ["量序云返回的数据不完整，稍后会自动重试。", "Liangxu returned incomplete data; it will retry automatically."],
    transportMissing: ["服务器缺少量序云组件，请联系管理员。", "The Liangxu component is missing on the server. Contact an administrator."],
    username: ["没有可用的子账号序号，请调整前缀后再试。", "No subaccount sequence number is available. Change the prefix and try again."],
  } : {
    auth: ["G1 平台账号或密码不正确，请到「供应商」页更新。", "The G1 platform account or password is incorrect. Update it on the Suppliers page."],
    credentials: ["G1 平台账号配置无效，请到「供应商」页更新。", "The saved G1 credentials are invalid. Update them on the Suppliers page."],
    invalidUsername: ["G1 平台账号配置无效，请到「供应商」页更新。", "The saved G1 credentials are invalid. Update them on the Suppliers page."],
    invalidPassword: ["G1 平台账号配置无效，请到「供应商」页更新。", "The saved G1 credentials are invalid. Update them on the Suppliers page."],
    blocked: ["当前 G1 账号被限制创建子账号。", "This G1 account is currently blocked from creating subaccounts."],
    rateLimited: ["G1 平台请求过于频繁，稍后会自动重试。", "G1 is rate-limiting requests. It will retry automatically."],
  };
  const keptNote = apiHub
    ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 APIHub 子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and APIHub subaccounts are kept.")
    : kangaroo
      ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和袋鼠总供货商子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and Kangaroo supplier subaccounts are kept.")
      : supper
        ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 Supper 总供应商子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and Supper supplier subaccounts are kept.")
        : tmd
          ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 TMD 总供应商子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and TMD supplier subaccounts are kept.")
          : nonoapi
            ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 NonoAPI 总供应商子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and NonoAPI supplier subaccounts are kept.")
            : hotkey
              ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 Hotkey 子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and Hotkey subaccounts are kept.")
              : xlink
              ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 Xlink 下级账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and Xlink child accounts are kept.")
              : lk999
              ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 lk999 下级账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and lk999 sub-accounts are kept.")
              : g8088
              ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 8088 成员账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and 8088 member accounts are kept.")
              : oai
              ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 OAI 成员账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and OAI member accounts are kept.")
              : bykey
              ? t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和量序云子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and Liangxu subaccounts are kept.")
              : t("当前领取模式不是「开放领取」，暂不自动开号；已有未领取账号和 G1 子账号保留。", "Claim mode is not Open, so automatic provisioning is paused. Existing unassigned seats and G1 subaccounts are kept.");
  if (!auto.enabled) {
    if (auto.status === "completed") {
      if (auto.lastRunAt) {
        return `${t("本批已生成到目标数量，自动开号已停止。", "This batch reached the target and provisioning has stopped.")} ${t("最近运行", "Last run")} ${formatDate.format(new Date(auto.lastRunAt))}`;
      }
      return t("本批已生成到目标数量，自动开号已停止。", "This batch reached the target and provisioning has stopped.");
    }
    if (auto.status === "above_target") {
      if (auto.lastRunAt) {
        return `${t("当前可领取数量已不低于目标，本批未生成新账号，自动已停止。", "Claimable stock already meets or exceeds the target; no accounts were added and provisioning has stopped.")} ${t("最近运行", "Last run")} ${formatDate.format(new Date(auto.lastRunAt))}`;
      }
      return t("当前可领取数量已不低于目标，本批未生成新账号，自动已停止。", "Claimable stock already meets or exceeds the target; no accounts were added and provisioning has stopped.");
    }
    return t("未开启自动开号。", "Automatic provisioning is off.");
  }
  let text: string;
  if (mode !== "open" && auto.status !== "running") {
    text = keptNote;
    if (auto.lastRunAt) {
      text += ` ${t("最近运行", "Last run")} ${formatDate.format(new Date(auto.lastRunAt))}`;
    }
    return text;
  }
  switch (auto.status) {
    case "unconfigured":
      text = apiHub
        ? t("请先在「供应商」页保存 APIHub 平台账号。", "Save the APIHub platform credentials on the Suppliers page first.")
        : kangaroo
          ? t("请先在「供应商」页保存袋鼠总供货商账号。", "Save the Kangaroo supplier credentials on the Suppliers page first.")
          : supper
            ? t("请先在「供应商」页保存 Supper 总供应商账号。", "Save the Supper supplier credentials on the Suppliers page first.")
            : tmd
              ? t("请先在「供应商」页保存 TMD 总供应商账号。", "Save the TMD supplier credentials on the Suppliers page first.")
              : nonoapi
                ? t("请先在「供应商」页保存 NonoAPI 总供应商账号。", "Save the NonoAPI supplier credentials on the Suppliers page first.")
                : hotkey
                  ? t("请先在「供应商」页保存 Hotkey 总供应商账号。", "Save the Hotkey supplier credentials on the Suppliers page first.")
                  : xlink
                  ? t("请先在「供应商」页保存 Xlink 总供应商账号。", "Save the Xlink supplier credentials on the Suppliers page first.")
                  : lk999
                  ? t("请先在「供应商」页保存 lk999 总供应商账号。", "Save the lk999 supplier credentials on the Suppliers page first.")
                  : g8088
                  ? t("请先在「供应商」页保存 8088 总供货商账号。", "Save the 8088 supplier credentials on the Suppliers page first.")
                  : oai
                  ? t("请先在「供应商」页保存 OAI 总供应商账号。", "Save the OAI supplier credentials on the Suppliers page first.")
                  : bykey
                  ? t("请先在「供应商」页保存量序云账号。", "Save the Liangxu credentials on the Suppliers page first.")
                  : t("请先在「供应商」页保存 G1 平台账号。", "Save the G1 platform credentials on the Suppliers page first.");
      break;
    case "quota":
      text = t("G1 子账号配额已满或当前不可创建，库存未补足。", "The G1 child-account quota is full or creation is currently unavailable.");
      break;
    case "above_target":
      text = t("当前余量已高于目标库存，不会删除已有账号。", "Current stock is above the target; existing seats are not deleted.");
      break;
    case "provisioned":
      text = t("上次运行已自动补充库存。", "The last run added seats automatically.");
      break;
    case "paused":
      text = mode === "open"
        ? t("领取模式已开放，等待后台任务检查并补充库存。", "Claims are open; waiting for the background worker to check stock.")
        : keptNote;
      break;
    case "idle":
      text = t("库存已达标，无需补充。", "Stock meets the target; nothing to add.");
      break;
    case "running":
      text = t("正在检查并补充库存…", "Checking and replenishing stock…");
      break;
    case "error":
      text = errorText[auto.error]
        ? t(errorText[auto.error][0], errorText[auto.error][1])
        : t("自动开号失败，稍后会自动重试。", "Automatic provisioning failed and will retry later.");
      break;
    case "":
      text = auto.enabled
        ? t("已开启，等待后台任务运行。", "Enabled; waiting for the background worker.")
        : t("未开启自动开号。", "Automatic provisioning is off.");
      break;
    default:
      text = t("状态未知，稍后会自动重试。", "Unknown status; it will retry later.");
  }
  if (auto.lastRunAt) {
    text += ` ${t("最近运行", "Last run")} ${formatDate.format(new Date(auto.lastRunAt))}`;
  }
  return text;
}

export default async function InventoryPage({ searchParams }: InventoryPageProps) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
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
  const tab = inventoryTab(params.tab);
  const page = typeof params.page === "string" && /^[1-9]\d{0,7}$/.test(params.page) ? Number(params.page) : 1;
  const [stations, defaultWithdrawalLimit] = await Promise.all([
    getAdminInventory(),
    getWithdrawalDailyLimit().catch(() => 1),
  ]);
  const selected = stations.find((station) => station.id === params.station);
  const publicStock = stations.reduce((sum, station) => sum + (station.publicationStatus === "published" ? station.available : 0), 0);
  const [claimedSeats, { records, hasMore }] = await Promise.all([
    tab === "claimed" ? listClaimedSeats(selected?.id) : Promise.resolve([]),
    tab === "allocations" ? getAllocationHistory(page) : Promise.resolve({ records: [], hasMore: false }),
  ]);
  const historyMembers = tab === "allocations" && records.length ? await listMembers() : [];
  const members = new Map(historyMembers.map((member) => [member.id, member.name] as const));
  const releaseErrors = new Map([
    ["SEAT_NOT_FOUND", t("账号不存在，请刷新列表。", "Seat not found. Refresh the list.")],
    ["SEAT_NOT_CLAIMED", t("该账号已在可用池中，无需再次释放。", "This seat is already back in the pool.")],
    ["SEAT_CHANGED", t("账号已重新分配，请核对后再操作。", "This seat has been reassigned. Check the new claim before releasing it.")],
    ["SEAT_STATION_MISSING", t("原号台或库存已不存在，无法释放该账号。", "The original platform or inventory no longer exists. This seat cannot be released.")],
  ]);
  const error = typeof params.error === "string" && params.error.slice(0, 120);
  const added = typeof params.added === "string" && /^\d{1,3}$/.test(params.added) ? Number(params.added) : null;

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("账号库存", "Seat inventory")}</h1>
            <p className={styles.muted}>{t(
              "每位会员每台限领一个。仅已发布、开放领取且有余量的号台可分配，与收量状态无关。",
              "Each member can claim one seat per platform. Only published platforms with open claims and available seats can assign seats, regardless of intake status.",
            )}</p>
          </div>
          <nav className={local.tabs} aria-label={t("账号库存分区", "Inventory sections")}>
            <Link className={`${local.tab} ${tab === "stock" ? local.tabActive : ""}`}
              href={inventoryTabHref(path, "stock")} aria-current={tab === "stock" ? "page" : undefined}>
              {t("各台余量", "Stock")}
            </Link>
            <Link className={`${local.tab} ${tab === "claimed" ? local.tabActive : ""}`}
              href={inventoryTabHref(path, "claimed")} aria-current={tab === "claimed" ? "page" : undefined}>
              {t("已领账号 / 换号", "Claimed seats / Reassignments")}
            </Link>
            <Link className={`${local.tab} ${tab === "allocations" ? local.tabActive : ""}`}
              href={inventoryTabHref(path, "allocations")} aria-current={tab === "allocations" ? "page" : undefined}>
              {t("分配记录", "Allocation history")}
            </Link>
          </nav>
        </div>

        {!selected && error && <FeedbackNotice tone="error" message={localizeMessage(error, locale)} clearParams={["error"]} triggerKey={Date.now()} />}

        {tab === "stock" && (<section className={styles.card}>
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("各台余量", "Available seats by platform")}</h2>
              <p className={styles.muted}>{t("余量包含暂停领取的未分配账号。点击「管理」调整模式、说明或批量补货。", "Counts include unassigned seats on paused platforms. Select Manage to change the mode, edit the note or add seats in bulk.")}</p>
            </div>
            <span className={styles.countPill}>{t("已发布台余量", "Available on published platforms:")} {publicStock}</span>
          </div>
          {stations.length === 0 && <p className={styles.muted}>{t("暂无号台，请先在号台管理中新增。", "No platforms yet. Add one in Platform management first.")}</p>}
          {stations.map((station) => {
            const isSelected = selected?.id === station.id;
            const status = isSelected ? <>
              {error && <FeedbackNotice tone="error" message={localizeMessage(error, locale)} clearParams={["error"]} triggerKey={Date.now()} />}
              {!error && added !== null && (
                <FeedbackNotice
                  tone="success"
                  message={`${t(`${station.name} 的库存设置已保存。`, `Inventory settings saved for ${station.name}.`)}${added > 0 ? t(`已新增 ${added} 个账号。`, ` Added ${added} ${added === 1 ? "seat" : "seats"}.`) : ""}`}
                  clearParams={["added"]}
                  triggerKey={Date.now()}
                />
              )}
            </> : null;
            return (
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
                <InventoryDialog
                  title={`${station.name} · ${t("库存设置", "Inventory settings")}`}
                  stationName={station.name}
                  manageLabel={t("管理", "Manage")}
                  manageAriaLabel={t(`管理 ${station.name} 库存`, `Manage inventory for ${station.name}`)}
                  closeLabel={t("关闭", "Close")}
                  defaultOpen={isSelected && (added !== null || !!error)}
                  status={status}
                >
                  <InventoryEditor station={station} modeLabels={modeLabels}
                    autoStatus={autoStatusText(station.autoProvision, station.mode, t, dateFormat)}
                    defaultWithdrawalLimit={defaultWithdrawalLimit} t={t} />
                </InventoryDialog>
              </div>
            );
          })}
        </section>)}

        {tab === "claimed" && (<section className={`${styles.card} ${local.anchor}`} id="claimed-seats">
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("已领账号 / 换号", "Claimed seats / Reassignments")}{selected && ` · ${selected.name}`}</h2>
              <p className={styles.muted}>{t(
                "显示最近 200 条领取记录（北京时间）。释放后账号退回原号台，开放领取时会员可重新领取。",
                "Showing the 200 most recent claims in Beijing time. Released seats return to the original platform. Members can claim again when claims are open.",
              )}</p>
            </div>
            {selected && <Link className={styles.buttonSecondary} href={inventoryTabHref(path, "claimed")}>{t("查看全部号台", "Show all platforms")}</Link>}
          </div>
          {typeof params.releaseError === "string" ? (
            <FeedbackNotice
              tone="error"
              message={releaseErrors.get(params.releaseError) ?? t("释放失败，请刷新后重试。", "Could not release the seat. Refresh and try again.")}
              clearParams={["releaseError"]}
              triggerKey={Date.now()}
            />
          ) : params.released === "1" && (
            <FeedbackNotice
              tone="success"
              message={t("账号已释放并退回原号台。", "Seat released and returned to the original platform.")}
              clearParams={["released"]}
              triggerKey={Date.now()}
            />
          )}
          {claimedSeats.length === 0 ? <p className={styles.muted}>{t("暂无已领账号。", "No claimed seats.")}</p> : (
            <div className={`${styles.tableWrap} ${local.claimed}`}>
              <table className={`${styles.table} ${local.history}`} aria-label={t("已领账号", "Claimed seats")}>
                <thead>
                  <tr>
                    <th>{t("号台", "Platform")}</th><th>{t("账号名", "Account name")}</th><th>{t("会员", "Member")}</th>
                    <th>{t("领取时间", "Claimed at")}</th><th>{t("操作", "Action")}</th>
                  </tr>
                </thead>
                <tbody>
                  {claimedSeats.map((seat) => {
                    const accountLabel = seat.accountName ?? seat.code;
                    return (
                    <tr key={seat.code}>
                      <td>{seat.stationName}</td>
                      <td><code>{accountLabel}</code></td>
                      <td>{seat.memberName || "—"}</td>
                      <td><time dateTime={seat.claimedAt}>{dateFormat.format(new Date(seat.claimedAt))}</time></td>
                      <td>
                        <AdminActionForm action={releaseSeatAction} scrollOnRedirect>
                          <input type="hidden" name="seatCode" value={seat.code} />
                          <input type="hidden" name="stationId" value={seat.stationId} />
                          <input type="hidden" name="memberId" value={seat.memberId} />
                          <input type="hidden" name="claimedAt" value={seat.claimedAt} />
                          {selected && <input type="hidden" name="filtered" value="1" />}
                          <ConfirmSubmitButton className={styles.buttonDanger} confirmMessage={t(
                            `确认释放会员 ${seat.memberId} 的账号 ${accountLabel}？账号将退回「${seat.stationName}」，其他会员也可以领取。`,
                            `Release seat ${accountLabel} from member ${seat.memberId}? It will return to ${seat.stationName} and other members can claim it.`,
                          )}>{t("换号释放", "Release seat")}</ConfirmSubmitButton>
                        </AdminActionForm>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>)}

        {tab === "allocations" && (<section className={`${styles.card} ${local.anchor}`} id="allocations">
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("分配记录", "Allocation history")}</h2>
              <p className={styles.muted}>{t("按领取时间倒序，每页 50 条，时间均为北京时间。号台名称以领取时为准。", "Most recent claims first, 50 per page. All times are in Beijing time. Platform names are shown as they were at the time of each claim.")}</p>
            </div>
            <span className={styles.countPill}>{t(`第 ${page} 页`, `Page ${page}`)}</span>
          </div>
          {records.length === 0 ? <p className={styles.muted}>{t("本页暂无分配记录。", "No allocations on this page.")}</p> : (
            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${local.history}`} aria-label={t("账号分配记录", "Seat allocation history")}>
                <thead>
                  <tr>
                    <th>{t("领取时间", "Claimed at")}</th><th>{t("号台", "Platform")}</th><th>{t("号台账号", "Platform account")}</th>
                    <th>{t("会员名称", "Member name")}</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id}>
                      <td><time dateTime={record.claimedAt}>{dateFormat.format(new Date(record.claimedAt))}</time></td>
                      <td>{record.stationName}</td>
                      <td>{record.accountName ? <code>{record.accountName}</code> : "—"}</td>
                      <td>{members.get(record.memberId) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(page > 1 || hasMore) && (
            <nav className={styles.actions} aria-label={t("分配记录分页", "Allocation history pagination")}>
              {page > 1 && <Link className={styles.buttonSecondary} href={inventoryTabHref(path, "allocations", { page: page - 1 })}>{t("上一页", "Previous")}</Link>}
              {hasMore && <Link className={styles.buttonSecondary} href={inventoryTabHref(path, "allocations", { page: page + 1 })}>{t("下一页", "Next")}</Link>}
            </nav>
          )}
        </section>)}
      </div>
    </main>
  );
}
