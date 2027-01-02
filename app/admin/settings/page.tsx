import { redirect } from "next/navigation";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { hasAdminSession } from "../../../lib/auth";
import { getSiteSettings } from "../../../lib/db";
import { getAdminSecuritySummary } from "@/lib/admin-security-settings";
import { getRuntimeSettingsForm } from "@/lib/runtime-settings";
import { getYesCaptchaSettingsForm } from "@/lib/yescaptcha-settings";
import { getRequestAdminPath } from "../../../lib/request-admin-path";
import { AdminActionForm } from "../admin-action-form";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import styles from "../admin.module.css";
import { saveSettingsAction, saveContactLinksAction } from "./actions";
import { getSiteContactLinks } from "@/lib/site-contact-links";
import { saveAdminSecurityAction } from "./security-actions";
import { saveRuntimeSettingsAction, savePayoutMethodSettingsAction, saveWithdrawalDailyLimitAction } from "./runtime-actions";
import { savePlatformGroupsAction } from "./platform-group-actions";
import { formatPlatformGroupPresetsText, getPlatformGroups } from "@/lib/platform-groups";
import { getPayoutMethodSettings } from "@/lib/payout-method-settings";
import { getWithdrawalDailyLimit, MAX_WITHDRAWAL_DAILY_LIMIT } from "@/lib/withdrawal-daily-limit";
import { saveYesCaptchaSettingsAction } from "../bykey/settings-actions";
import { SettingsSubmitButton } from "./submit-button";
import { IconSettings } from "./icon-settings";
import { RegistrationSettings } from "./registration-settings";
import { SettingsTabs } from "./settings-tabs";
import { getRegistrationPolicy } from "@/lib/registration-settings";
import { registrationMailReady } from "@/lib/registration-mail";

export const metadata = { robots: { index: false, follow: false } };

type SettingsTabId = "basics" | "registration" | "icons" | "platformGroups" | "runtime" | "captcha" | "security";

interface SettingsPageProps {
  searchParams: Promise<{
    tab?: string;
    error?: string;
    saved?: string;
    securityError?: string;
    securitySaved?: string;
    securityRequired?: string;
    runtimeError?: string;
    runtimeSaved?: string;
    payoutError?: string;
    payoutSaved?: string;
    withdrawalLimitError?: string;
    withdrawalLimitSaved?: string;
    platformGroupsError?: string;
    platformGroupsSaved?: string;
    captchaError?: string;
    captchaSaved?: string;
    contactError?: string;
    contactSaved?: string;
  }>;
}

function resolveSettingsTab(
  params: Awaited<SettingsPageProps["searchParams"]>,
  allowed: SettingsTabId[],
  setupOnly: boolean,
): SettingsTabId {
  const requested = typeof params.tab === "string" ? params.tab : "";
  if (requested && allowed.includes(requested as SettingsTabId)) return requested as SettingsTabId;
  if (params.securityError || params.securitySaved || params.securityRequired) return "security";
  if (params.platformGroupsError || params.platformGroupsSaved) return "platformGroups";
  if (params.runtimeError || params.runtimeSaved || params.payoutError || params.payoutSaved || params.withdrawalLimitError || params.withdrawalLimitSaved) return "runtime";
  if (params.captchaError || params.captchaSaved) return "captcha";
  if (params.error || params.saved || params.contactError || params.contactSaved) return "basics";
  return setupOnly ? "security" : "basics";
}

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  if (!(await hasAdminSession())) redirect((await getRequestAdminPath()) + "/login");
  const { locale, t } = await getI18n();
  const [settings, security, runtime, registration, captcha, payoutMethods, platformGroups, withdrawalDailyLimit, contactLinks, params] = await Promise.all([
    getSiteSettings(), getAdminSecuritySummary(), getRuntimeSettingsForm(), getRegistrationPolicy(),
    getYesCaptchaSettingsForm(), getPayoutMethodSettings(), getPlatformGroups(), getWithdrawalDailyLimit(), getSiteContactLinks(), searchParams,
  ]);
  const setupOnly = process.env.NODE_ENV === "production" && !security.adminTotpConfigured;
  const allowedTabs: SettingsTabId[] = setupOnly
    ? ["security"]
    : ["basics", "registration", "icons", "platformGroups", "runtime", "captcha", "security"];
  const captchaReady = captcha.configured && captcha.proxyConfigured;
  const activeTab = resolveSettingsTab(params, allowedTabs, setupOnly);
  const flashKey = Date.now();

  const basicsTab = (
    <section className={styles.card}>
      <h2>{t("站点基础信息", "Site information")}</h2>
      {params.error && <FeedbackNotice tone="error" message={localizeMessage(params.error, locale)} clearParams={["error"]} triggerKey={flashKey} />}
      {params.saved && <FeedbackNotice tone="success" message={t("站点设置已保存。", "Site settings saved.")} clearParams={["saved"]} triggerKey={flashKey} />}
      <AdminActionForm key={`site:${settings.updatedAt}`} action={saveSettingsAction}>
        <input type="hidden" name="updatedAt" value={settings.updatedAt} />
        <div className={styles.field}>
          <label htmlFor="site-name">{t("站点名称", "Site name")}</label>
          <input className={styles.input} id="site-name" name="siteName" maxLength={40} defaultValue={settings.siteName} required />
        </div>
        <div className={styles.field}>
          <label htmlFor="introduction">{t("首页介绍", "Homepage introduction")}</label>
          <textarea className={styles.textarea} id="introduction" name="introduction" maxLength={300} defaultValue={settings.introduction} />
        </div>
        <div className={styles.field}>
          <label htmlFor="cooperation">{t("合作说明", "Partnership details")}</label>
          <textarea className={styles.textarea} id="cooperation" name="cooperationText" maxLength={1000} defaultValue={settings.cooperationText} />
        </div>
        <div className={styles.field}>
          <label htmlFor="channel-url">{t("官方社群链接", "Official community URL")}</label>
          <input className={styles.input} id="channel-url" name="channelUrl" type="url" maxLength={500} defaultValue={settings.channelUrl} placeholder="https://t.me/..." />
          <span className={styles.muted}>{t("展示在页脚和全站右侧悬浮联系栏。", "Shown in the footer and the floating contact bar.")}</span>
        </div>
        <div className={styles.field}>
          <label htmlFor="contact-url">{t("联系咨询链接", "Contact URL")}</label>
          <input className={styles.input} id="contact-url" name="contactUrl" type="url" maxLength={500} defaultValue={settings.contactUrl} placeholder={t("没有联系人时留空", "Leave blank if there is no contact person")} />
        </div>
        <div className={styles.field}>
          <label htmlFor="site-url">{t("网站公开地址", "Public site URL")}</label>
          <input className={styles.input} id="site-url" name="siteUrl" type="url" maxLength={500} defaultValue={settings.siteUrl} placeholder={t("上线后填写，例如 https://example.com", "Enter the URL after launch, e.g. https://example.com")} />
        </div>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存设置", "Save settings")}</SettingsSubmitButton>
      </AdminActionForm>

      <h3>{t("右侧悬浮联系栏", "Floating contact bar")}</h3>
      <p className={styles.muted}>
        {t(
          "整站右侧固定展示的联系入口。官方社群和联系咨询使用上方保存的链接；TG 频道和在线客服在此单独设置，留空则不显示对应按钮。",
          "Fixed contact shortcuts shown on the right side of every page. Community and contact use the URLs saved above; set the TG channel and live support links here. Leave a field blank to hide that button.",
        )}
      </p>
      {params.contactError && <FeedbackNotice tone="error" message={localizeMessage(params.contactError, locale)} clearParams={["contactError"]} triggerKey={flashKey} />}
      {params.contactSaved && <FeedbackNotice tone="success" message={t("联系栏设置已保存。", "Contact bar settings saved.")} clearParams={["contactSaved"]} triggerKey={flashKey} />}
      <AdminActionForm key={`contact-links:${contactLinks.telegramUrl}:${contactLinks.serviceUrl}`} action={saveContactLinksAction}>
        <div className={styles.field}>
          <label htmlFor="telegram-url">{t("TG 频道链接", "TG channel URL")}</label>
          <input className={styles.input} id="telegram-url" name="telegramUrl" type="url" maxLength={500} defaultValue={contactLinks.telegramUrl} placeholder="https://t.me/..." />
        </div>
        <div className={styles.field}>
          <label htmlFor="service-url">{t("在线客服链接", "Live support URL")}</label>
          <input className={styles.input} id="service-url" name="serviceUrl" type="url" maxLength={500} defaultValue={contactLinks.serviceUrl} placeholder={t("没有在线客服时留空", "Leave blank if there is no live support")} />
        </div>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存联系栏设置", "Save contact bar")}</SettingsSubmitButton>
      </AdminActionForm>
    </section>
  );

  const registrationTab = <RegistrationSettings policy={registration} mailReady={registrationMailReady()} />;

  const iconsTab = <IconSettings />;

  const platformGroupsTab = (
    <section className={styles.card}>
      <div className={styles.tableHeading}>
        <div>
          <h2>{t("号台平台分组与套餐预设", "Platform groups & plan presets")}</h2>
          <p className={styles.muted}>
            {t(
              "这里预设的平台分组会出现在号台管理的平台分组选项中，并决定前台筛选和海报分组的显示顺序。每行一个分组，格式为：分组名称: 套餐1, 套餐2。",
              "Groups preset here appear as options in platform management and set the display order of public filters and poster groups. Use one group per line: Group name: plan1, plan2.",
            )}
          </p>
        </div>
      </div>
      {params.platformGroupsError && <FeedbackNotice tone="error" message={localizeMessage(params.platformGroupsError, locale)} clearParams={["platformGroupsError"]} triggerKey={flashKey} />}
      {params.platformGroupsSaved && <FeedbackNotice tone="success" message={t("平台分组已保存并立即生效。", "Platform groups saved and active immediately.")} clearParams={["platformGroupsSaved"]} triggerKey={flashKey} />}
      <AdminActionForm
        key={`platform-groups:${platformGroups.map(group => `${group.name}:${group.tags.join(",")}`).join("|")}`}
        action={savePlatformGroupsAction}
      >
        <div className={styles.field}>
          <label htmlFor="platform-groups-text">{t("平台分组", "Platform groups")}</label>
          <textarea
            className={styles.textarea}
            id="platform-groups-text"
            name="platformGroups"
            rows={8}
            required
            spellCheck={false}
            defaultValue={formatPlatformGroupPresetsText(platformGroups)}
          />
          <span className={styles.muted}>
            {t(
              "套餐标签用逗号或顿号分隔，也可以留空。删除或重命名分组不会改动已有号台，已有号台会继续保留原分组名称。",
              "Separate plan tags with commas, or leave them empty. Deleting or renaming a group does not change existing platforms; they keep their original group name.",
            )}
          </span>
        </div>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存平台分组", "Save platform groups")}</SettingsSubmitButton>
      </AdminActionForm>
    </section>
  );

  const runtimeTab = (
    <section className={styles.card}>
      <div className={styles.tableHeading}>
        <div>
          <h2>{t("Telegram 与 AgentData 运行配置", "Telegram and AgentData runtime settings")}</h2>
          <p className={styles.muted}>
            {t(
              "保存后应用会立即读取新配置，无需重启。敏感字段只显示配置状态，留空会保留原值。",
              "Changes are read immediately without restarting the application. Secret values are never shown. Leave a secret blank to keep the current value.",
            )}
          </p>
        </div>
        <div className={styles.statusBadges}>
          <span className={runtime.telegramBotUsername && runtime.telegramPublicUrl ? styles.statusPillOk : styles.statusPillOff}>
            Telegram · {runtime.telegramBotUsername && runtime.telegramPublicUrl ? t("已配置", "Configured") : t("未配置", "Off")}
          </span>
          <span className={runtime.agentdataSupplierConfigured && runtime.agentdataUsageField ? styles.statusPillOk : styles.statusPillOff}>
            AgentData · {runtime.agentdataSupplierConfigured && runtime.agentdataUsageField ? t("已配置", "Configured") : t("未配置", "Off")}
          </span>
        </div>
      </div>
      {params.runtimeError && <FeedbackNotice tone="error" message={localizeMessage(params.runtimeError, locale)} clearParams={["runtimeError"]} triggerKey={flashKey} />}
      {params.runtimeSaved && <FeedbackNotice tone="success" message={t("运行配置已保存并立即生效。", "Runtime settings saved and active immediately.")} clearParams={["runtimeSaved"]} triggerKey={flashKey} />}
      <AdminActionForm
        key={`runtime:${runtime.telegramPublicUrl}:${runtime.telegramBotUsername}:${runtime.telegramWebhookSecretConfigured}:${runtime.telegramNotifyConfigured}:${runtime.agentdataSupplierConfigured}:${runtime.agentdataUsageField}:${runtime.agentdataUsageTimezone}:${runtime.agentdataUsageUnit}`}
        action={saveRuntimeSettingsAction}
      >
        <h3>{t("Telegram", "Telegram")}</h3>
        <div className={styles.field}>
          <label htmlFor="telegram-public-url">{t("公网地址", "Public URL")}</label>
          <input className={styles.input} id="telegram-public-url" name="telegramPublicUrl" type="url" maxLength={500}
            defaultValue={runtime.telegramPublicUrl} placeholder="https://example.com" />
        </div>
        <div className={styles.field}>
          <label htmlFor="telegram-bot-username">{t("机器人用户名", "Bot username")}</label>
          <input className={styles.input} id="telegram-bot-username" name="telegramBotUsername" maxLength={128}
            defaultValue={runtime.telegramBotUsername} placeholder="@your_bot" autoComplete="off" />
        </div>
        <div className={styles.field}>
          <label htmlFor="telegram-webhook-secret">{t("Webhook 密钥", "Webhook secret")}</label>
          <input className={styles.input} id="telegram-webhook-secret" name="telegramWebhookSecret" type="password"
            maxLength={255} autoComplete="new-password" placeholder={runtime.telegramWebhookSecretConfigured
              ? t("已配置，留空保持不变", "Configured. Leave blank to keep it")
              : t("输入 Telegram webhook 密钥", "Enter the Telegram webhook secret")} />
          {runtime.telegramWebhookSecretConfigured && <label className={styles.check}>
            <input type="checkbox" name="clearTelegramWebhookSecret" />
            {t("清除当前 Webhook 密钥", "Clear the current webhook secret")}
          </label>}
        </div>
        <div className={styles.field}>
          <label htmlFor="telegram-notify-token">{t("通知 Bot Token", "Notification bot token")}</label>
          <input className={styles.input} id="telegram-notify-token" name="telegramNotifyToken" type="password"
            maxLength={255} autoComplete="new-password" placeholder={runtime.telegramNotifyConfigured
              ? t("已配置，留空保持不变", "Configured. Leave blank to keep it")
              : t("输入 Bot Token，可留空关闭通知", "Enter a Bot Token, or leave blank to disable notifications")} />
          {runtime.telegramNotifyConfigured && <label className={styles.check}>
            <input type="checkbox" name="clearTelegramNotifyToken" />
            {t("清除当前通知 Token", "Clear the current notification token")}
          </label>}
        </div>
        <p className={styles.muted}>
          {t("公网地址或 Webhook 密钥改变后，还需要执行 npm run bot -- setup --apply，让 Telegram 服务器更新 Webhook。", "After changing the public URL or webhook secret, run npm run bot -- setup --apply to update Telegram's webhook target.")}
        </p>

        <h3>{t("AgentData 用量同步", "AgentData usage sync")}</h3>
        <div className={styles.field}>
          <label htmlFor="agentdata-supplier-token">{t("Supplier Token", "Supplier token")}</label>
          <input className={styles.input} id="agentdata-supplier-token" name="agentdataSupplierToken" type="password"
            maxLength={255} autoComplete="new-password" placeholder={runtime.agentdataSupplierConfigured
              ? t("已配置，留空保持不变", "Configured. Leave blank to keep it")
              : t("输入 AgentData Token", "Enter the AgentData token")} />
          {runtime.agentdataSupplierConfigured && <label className={styles.check}>
            <input type="checkbox" name="clearAgentdataSupplierToken" />
            {t("清除当前 Supplier Token", "Clear the current supplier token")}
          </label>}
        </div>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="agentdata-usage-field">{t("累计用量字段路径", "Usage field path")}</label>
            <input className={styles.input} id="agentdata-usage-field" name="agentdataUsageField" maxLength={255}
              defaultValue={runtime.agentdataUsageField} placeholder="data.usage" autoComplete="off" />
          </div>
          <div className={styles.field}>
            <label htmlFor="agentdata-usage-timezone">{t("时区", "Timezone")}</label>
            <input className={styles.input} id="agentdata-usage-timezone" name="agentdataUsageTimezone" maxLength={80}
              defaultValue={runtime.agentdataUsageTimezone} placeholder="Asia/Shanghai" autoComplete="off" />
          </div>
        </div>
        <div className={styles.field}>
          <label htmlFor="agentdata-usage-unit">{t("用量单位", "Usage unit")}</label>
          <input className={styles.input} id="agentdata-usage-unit" name="agentdataUsageUnit" maxLength={40}
            defaultValue={runtime.agentdataUsageUnit} placeholder="刀" autoComplete="off" />
        </div>
        <p className={styles.muted}>
          {t("修改 AgentData 字段、时区或单位后，已有计量表会进入配置核对状态，核对完成后才会继续同步。", "Changing the AgentData field, timezone or unit places existing meters into configuration review before syncing continues.")}
        </p>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存运行配置", "Save runtime settings")}</SettingsSubmitButton>
      </AdminActionForm>

      <h3>{t("会员收款方式", "Member payout methods")}</h3>
      <p className={styles.muted}>
        {t(
          "控制会员是否可以在收款设置中绑定支付宝、微信收款码。关闭后，会员无法上传或删除对应收款码，也不能在提现时选择该方式；已上传的收款码会保留，重新开启后恢复。",
          "Control whether members can bind Alipay and WeChat Pay QR codes in Payout settings. When disabled, members cannot upload or remove that QR code or choose it for withdrawals. Existing QR codes are kept and become available again when re-enabled.",
        )}
      </p>
      {params.payoutError && <FeedbackNotice tone="error" message={t("收款方式设置保存失败，请稍后重试。", "Could not save payout method settings. Try again later.")} clearParams={["payoutError"]} triggerKey={flashKey} />}
      {params.payoutSaved && <FeedbackNotice tone="success" message={t("收款方式设置已保存并立即生效。", "Payout method settings saved and active immediately.")} clearParams={["payoutSaved"]} triggerKey={flashKey} />}
      <AdminActionForm
        key={`payout-methods:${payoutMethods.alipayEnabled}:${payoutMethods.wechatEnabled}`}
        action={savePayoutMethodSettingsAction}
      >
        <label className={styles.check}>
          <input type="checkbox" name="alipayEnabled" defaultChecked={payoutMethods.alipayEnabled} />
          {t("允许绑定支付宝收款码", "Allow Alipay QR code binding")}
        </label>
        <label className={styles.check}>
          <input type="checkbox" name="wechatEnabled" defaultChecked={payoutMethods.wechatEnabled} />
          {t("允许绑定微信收款码", "Allow WeChat Pay QR code binding")}
        </label>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存收款方式设置", "Save payout method settings")}</SettingsSubmitButton>
      </AdminActionForm>

      <h3>{t("默认每日提现申请次数", "Default daily withdrawal request limit")}</h3>
      <p className={styles.muted}>
        {t(
          `作为未单独设置次数号台的默认值：每位会员每个号台每个自然日（北京时间 00:00–23:59）最多可以提交几次提现申请，默认 1 次，可设置 1–${MAX_WITHDRAWAL_DAILY_LIMIT} 次。各号台可在「账号库存」中单独自定义次数；每个号台独立计算，达到上限后该号台当天无法再次提交，弹窗会显示该号台今日剩余次数。`,
          `Default for platforms without a custom limit: how many withdrawal requests each member can submit per platform per natural day (Beijing time 00:00–23:59). Default is 1, range 1–${MAX_WITHDRAWAL_DAILY_LIMIT}. Each platform can override this in Seat inventory; limits are counted per platform, and the dialog shows the remaining count for that platform.`,
        )}
      </p>
      {params.withdrawalLimitError && <FeedbackNotice tone="error" message={t("提现次数限制保存失败，请检查输入后重试。", "Could not save the daily withdrawal limit. Check the value and try again.")} clearParams={["withdrawalLimitError"]} triggerKey={flashKey} />}
      {params.withdrawalLimitSaved && <FeedbackNotice tone="success" message={t("提现次数限制已保存并立即生效。", "Daily withdrawal limit saved and active immediately.")} clearParams={["withdrawalLimitSaved"]} triggerKey={flashKey} />}
      <AdminActionForm
        key={`withdrawal-daily-limit:${withdrawalDailyLimit}`}
        action={saveWithdrawalDailyLimitAction}
      >
        <div className={styles.field}>
          <label htmlFor="withdrawal-daily-limit">{t("每天可申请次数", "Requests allowed per day")}</label>
          <input className={styles.input} id="withdrawal-daily-limit" name="dailyLimit" type="number"
            min={1} max={MAX_WITHDRAWAL_DAILY_LIMIT} step={1} required
            defaultValue={withdrawalDailyLimit} inputMode="numeric" />
        </div>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存提现次数限制", "Save daily withdrawal limit")}</SettingsSubmitButton>
      </AdminActionForm>
    </section>
  );

  const captchaTab = (
    <section className={styles.card} id="yescaptcha-settings">
      <div className={styles.tableHeading}>
        <div>
          <h2>{t("YesCaptcha 过盾配置", "YesCaptcha challenge solver")}</h2>
          <p className={styles.muted}>
            {t(
              "全局公用的 Cloudflare 过盾配置，供量序等平台在返回 Cloudflare 验证时调用；未遇到验证时不会调用 YesCaptcha。",
              "Shared Cloudflare challenge-solver settings for Liangxu and any future platform that returns a Cloudflare challenge. YesCaptcha is only called when a challenge is returned.",
            )}
          </p>
        </div>
        <span className={captchaReady ? styles.statusPillOk : styles.statusPillOff}>
          {captchaReady ? t("已保存", "Saved") : captcha.configured ? t("缺少代理", "Proxy missing") : t("待配置", "Not configured")}
        </span>
      </div>
      {params.captchaError && <FeedbackNotice tone="error" message={localizeMessage(params.captchaError, locale)} clearParams={["captchaError"]} triggerKey={flashKey} />}
      {params.captchaSaved && <FeedbackNotice tone="success" message={t("过盾配置已加密保存。", "Challenge settings saved encrypted.")} clearParams={["captchaSaved"]} triggerKey={flashKey} />}
      <AdminActionForm key={`yescaptcha:${captcha.configured}:${captcha.proxyConfigured}:${captcha.node}`} action={saveYesCaptchaSettingsAction}>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="yescaptcha-client-key">{t("YesCaptcha Client Key", "YesCaptcha Client Key")}</label>
            <input className={styles.input} id="yescaptcha-client-key" name="clientKey" type="password"
              maxLength={500} autoComplete="new-password" spellCheck={false}
              placeholder={captcha.configured ? t("已配置，留空保持不变", "Configured. Leave blank to keep it") : t("输入 YesCaptcha Client Key", "Enter the YesCaptcha Client Key")} />
          </div>
          <div className={styles.field}>
            <label htmlFor="yescaptcha-proxy">{t("过盾代理", "Solver proxy")}</label>
            <input className={styles.input} id="yescaptcha-proxy" name="proxy" type="password"
              maxLength={1000} autoComplete="new-password" spellCheck={false}
              placeholder={captcha.proxyConfigured ? t("已配置，留空保持不变", "Configured. Leave blank to keep it") : t("公网代理 http:// 或 socks5://", "Public proxy http:// or socks5://")} />
          </div>
          <div className={styles.field}>
            <label htmlFor="yescaptcha-node">{t("YesCaptcha 接口节点", "YesCaptcha API node")}</label>
            <select className={styles.select} id="yescaptcha-node" name="node" defaultValue={captcha.node}>
              <option value="intl">{t("国际节点 · api.yescaptcha.com", "International · api.yescaptcha.com")}</option>
              <option value="cn">{t("国内节点 · cn.yescaptcha.com", "China · cn.yescaptcha.com")}</option>
            </select>
          </div>
        </div>
        {captcha.configured && (
          <label className={styles.check}>
            <input type="checkbox" name="clear" />{t("清除已保存的过盾配置", "Clear the saved challenge settings")}
          </label>
        )}
        <p className={styles.muted}>{t("Client Key 和过盾代理会加密保存；修改时留空会保留原值。", "The Client Key and solver proxy are stored encrypted. Leave a field blank to keep its current value.")}</p>
        <p className={styles.muted}>{t("YesCaptcha 的 CloudFlareTaskS3 必须使用公网代理，过盾得到的 cf_clearance 与该代理出口绑定；同一个代理也会用于平台请求，不能留空。", "YesCaptcha's CloudFlareTaskS3 requires a public proxy. The returned cf_clearance is bound to that proxy's exit IP, and the same proxy is reused for platform requests, so it cannot be blank.")}</p>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存过盾配置", "Save challenge settings")}</SettingsSubmitButton>
      </AdminActionForm>
    </section>
  );

  const securityTab = (
    <section className={styles.card}>
      <div className={styles.tableHeading}>
        <div>
          <h2>{t("登录安全设置", "Sign-in security")}</h2>
          <p className={styles.muted}>{t(
            "首次可先用管理员账号和密码登录，再在这里配置安全验证。Turnstile 私钥和验证器密钥会加密保存。",
            "For the first sign-in, use the administrator username and password, then configure the security checks here. Turnstile secret and authenticator keys are encrypted at rest.",
          )}</p>
        </div>
        <div className={styles.statusBadges}>
          <span className={security.turnstileConfigured ? styles.statusPillOk : styles.statusPillOff}>
            Turnstile · {security.turnstileConfigured ? t("已启用", "On") : t("未启用", "Off")}
          </span>
          <span className={security.adminTotpConfigured ? styles.statusPillOk : styles.statusPillOff}>
            {t("管理员 2FA", "Admin 2FA")} · {security.adminTotpConfigured ? t("已启用", "On") : t("未配置", "Off")}
          </span>
        </div>
      </div>
      {params.securityError && <FeedbackNotice tone="error" message={localizeMessage(params.securityError, locale)} clearParams={["securityError"]} triggerKey={flashKey} />}
      {params.securitySaved && <FeedbackNotice tone="success" message={t("安全设置已保存。", "Security settings saved.")} clearParams={["securitySaved"]} triggerKey={flashKey} />}
      <p className={styles.notice} role="status">
        {t(`Turnstile：${security.turnstileConfigured ? "已启用" : "未启用"}。管理员双重验证：${security.adminTotpConfigured ? "已启用" : "未配置"}。请配置管理员验证器后使用其他后台功能，Turnstile 可按需启用。`,
          `Turnstile: ${security.turnstileConfigured ? "enabled" : "disabled"}. Admin two-factor authentication: ${security.adminTotpConfigured ? "enabled" : "not configured"}. Configure the authenticator before using other admin pages. Turnstile is optional.`)}
      </p>
      <AdminActionForm
        key={`security:${security.turnstileConfigured}:${security.turnstileSiteKey}:${security.turnstileHostname}:${security.adminTotpConfigured}`}
        action={saveAdminSecurityAction}
      >
        <div className={styles.field}>
          <label htmlFor="turnstile-site-key">{t("Cloudflare Site Key", "Cloudflare Site Key")}</label>
          <input className={styles.input} id="turnstile-site-key" name="turnstileSiteKey" maxLength={255}
            defaultValue={security.turnstileSiteKey} autoComplete="off" />
        </div>
        <div className={styles.field}>
          <label htmlFor="turnstile-secret-key">{t("Cloudflare Secret Key", "Cloudflare Secret Key")}</label>
          <input className={styles.input} id="turnstile-secret-key" name="turnstileSecret" type="password"
            maxLength={255} autoComplete="new-password" placeholder={security.turnstileConfigured
              ? t("已配置，留空表示不更换", "Configured. Leave blank to keep the current key")
              : t("从 Cloudflare Turnstile 获取", "Get this from Cloudflare Turnstile")} />
        </div>
        <div className={styles.field}>
          <label htmlFor="turnstile-hostname">{t("网站域名", "Website hostname")}</label>
          <input className={styles.input} id="turnstile-hostname" name="turnstileHostname" maxLength={253}
            defaultValue={security.turnstileHostname} placeholder="pf.zzshu.cc" autoComplete="off" />
        </div>
        {security.turnstileConfigured && <label className={styles.field}>
          <span><input type="checkbox" name="disableTurnstile" /> {t("关闭 Turnstile", "Disable Turnstile")}</span>
        </label>}
        <p className={styles.muted}>{t(
          "启用时，Site Key、Secret Key 和域名都要填写。关闭 Turnstile 后，管理员和会员登录页都不再显示人机验证。",
          "When enabled, enter the Site Key, Secret Key and hostname. Disabling Turnstile removes the bot check from admin and member sign-in.",
        )}</p>
        <div className={styles.field}>
          <label htmlFor="admin-totp-secret">{t("管理员验证器密钥", "Admin authenticator secret")}</label>
          <input className={styles.input} id="admin-totp-secret" name="adminTotpSecret" type="password"
            maxLength={32} autoComplete="new-password" placeholder={security.adminTotpConfigured
              ? t("已配置，留空表示不更换", "Configured. Leave blank to keep the current key")
              : t("输入32位Base32密钥", "Enter the 32-character Base32 secret")} />
          <span className={styles.muted}>{t(
            "运行 node scripts/security-keys.cjs admin 生成密钥。先导入验证器，再输入密钥和当前6位动态码。更换密钥后需要重新登录。",
            "Run node scripts/security-keys.cjs admin to generate a key. Add it to your authenticator, then enter the key and its current 6-digit code. Changing the key requires a new sign-in.",
          )}</span>
        </div>
        {security.adminTotpConfigured && <div className={styles.field}>
          <label htmlFor="current-admin-totp-code">{t("当前验证器动态码", "Current authenticator code")}</label>
          <input className={styles.input} id="current-admin-totp-code" name="currentAdminTotpCode"
            inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
        </div>}
        <div className={styles.field}>
          <label htmlFor="admin-totp-code">{t("验证器动态码", "Authenticator code")}</label>
          <input className={styles.input} id="admin-totp-code" name="adminTotpCode" inputMode="numeric"
            pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
        </div>
        <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存安全设置", "Save security settings")}</SettingsSubmitButton>
      </AdminActionForm>
    </section>
  );

  const tabs = setupOnly
    ? [{ id: "security", label: t("管理员安全", "Admin security"), content: securityTab }]
    : [
        { id: "basics", label: t("基础信息", "Basics"), content: basicsTab },
        { id: "registration", label: t("登录与注册", "Sign-in & registration"), content: registrationTab },
        { id: "icons", label: t("站点图标", "Site icons"), content: iconsTab },
        { id: "platformGroups", label: t("号台分组", "Platform groups"), content: platformGroupsTab },
        { id: "runtime", label: t("运行配置", "Runtime"), content: runtimeTab },
        { id: "captcha", label: t("过盾配置", "Challenge solver"), content: captchaTab },
        { id: "security", label: t("管理员安全", "Admin security"), content: securityTab },
      ];

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation setupOnly={setupOnly} />
        <div className={styles.heading}>
          <div>
            <h1>{t("站点设置", "Site settings")}</h1>
            <p className={styles.muted}>{setupOnly
              ? t("请先配置管理员验证器，完成后重新登录即可使用后台。", "Set up the admin authenticator, then sign in again to access the dashboard.")
              : t("管理会员登录与注册、全站图标、网站介绍和联系方式。", "Manage member access, registration, site icons and contact information.")}</p>
          </div>
        </div>
        <SettingsTabs
          tabs={tabs}
          defaultTab={activeTab}
          ariaLabel={t("站点设置分类", "Site settings sections")}
        />
      </div>
    </main>
  );
}
