import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-access";
import { getApiHubCredentialsSummary } from "@/lib/admin-apihub-credentials";
import { getSupplierCredentialsSummary } from "@/lib/admin-supplier-credentials";
import { getAdminSupplierAccountSnapshot, getAdminSupplierSnapshot, listAdminSupplierAccounts, type AdminSupplierAccountSummary } from "@/lib/admin-supplier-snapshots";
import { getManualSupplierVolume } from "@/lib/supplier-volume";
import { getCustomSettlementU } from "@/lib/settlement-u";
import { getApiHubGuardCookieSummary } from "@/lib/apihub-guard-cookie";
import { getApiHubSupplierAccountPage, getApiHubSuppliersPage, parseApiHubSuppliersPage } from "@/lib/apihub-suppliers";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getYesCaptchaSettingsForm } from "@/lib/yescaptcha-settings";
import { getBykeyPersonUsageAccountPage, getBykeyPersonUsagePage, parseBykeyUsagePage } from "@/lib/bykey-usage";
import { ApiHubQuery } from "../apihub/query-form";
import { AdminActionForm } from "../admin-action-form";
import { BykeyQuery } from "../bykey/query-form";
import { One19Query } from "./one19-query-form";
import { G1Query } from "./g1-query-form";
import { KangarooQuery } from "./kangaroo-query-form";
import { SupperQuery } from "./supper-query-form";
import { TmdQuery } from "./tmd-query-form";
import { NonoapiQuery } from "./nonoapi-query-form";
import { HotkeyQuery } from "./hotkey-query-form";
import { OaiQuery } from "./oai-query-form";
import { Gateway8088Query } from "./8088-query-form";
import { XlinkQuery } from "./xlink-query-form";
import { Lk999Query } from "./lk999-query-form";
import { saveApiHubGuardCookieAction } from "../apihub/cookie-actions";
import { AdminNavigation } from "../nav";
import { FeedbackNotice } from "@/components/feedback-popup";
import { SettingsSubmitButton } from "../settings/submit-button";
import base from "../admin.module.css";
import styles from "./suppliers.module.css";
import { ProviderTabs } from "./provider-tabs";
import { resolveSupplierProvider, SUPPLIER_PROVIDERS, type SupplierProviderId } from "./providers";
import { saveSettlementUAction, saveSupplierManualVolumeAction } from "./volume-actions";
import { saveSupplierSyncIntervalsAction } from "./sync-actions";
import { defaultSyncIntervalSeconds, readSupplierSyncIntervals } from "@/lib/supplier-sync-intervals";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function SuppliersPage({ searchParams }: {
  searchParams: Promise<{ tab?: string | string[]; page?: string | string[]; cookieSaved?: string; cookieError?: string; volumeSaved?: string; volumeError?: string; settlementSaved?: string; settlementError?: string; syncSaved?: string; syncError?: string; account?: string }>;
}) {
  await requireAdminPage();
  const params = await searchParams;
  const activeTab = resolveSupplierProvider(params.tab);
  const selectedAccount = typeof params.account === "string" && /^[0-9a-f]{64}$/.test(params.account) ? params.account : null;
  const [{ locale, t }, adminPath, credentials, captcha, guardCookie,
    bykeyCredentials, one19Credentials, g1Credentials, kangarooCredentials, supperCredentials, tmdCredentials, nonoapiCredentials, hotkeyCredentials, oaiCredentials, gateway8088Credentials, xlinkCredentials, lk999Credentials,
    apihubResult, bykeyResult, one19Result, g1Result, kangarooResult, supperResult, tmdResult, nonoapiResult, hotkeyResult, oaiResult, gateway8088Result, xlinkResult, lk999Result, manualVolume, customSettlementU, accountsByProvider, selectedSnapshot] = await Promise.all([
    getI18n(),
    getRequestAdminPath(),
    getApiHubCredentialsSummary(),
    getYesCaptchaSettingsForm(),
    getApiHubGuardCookieSummary(),
    getSupplierCredentialsSummary("bykey").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("119").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("g1").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("kangaroo").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("supper").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("tmd").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("nonoapi").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("hotkey").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("oai").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("8088").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("xlink").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("lk999").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getAdminSupplierSnapshot("apihub").catch(() => null),
    getAdminSupplierSnapshot("bykey").catch(() => null),
    getAdminSupplierSnapshot("119").catch(() => null),
    getAdminSupplierSnapshot("g1").catch(() => null),
    getAdminSupplierSnapshot("kangaroo").catch(() => null),
    getAdminSupplierSnapshot("supper").catch(() => null),
    getAdminSupplierSnapshot("tmd").catch(() => null),
    getAdminSupplierSnapshot("nonoapi").catch(() => null),
    getAdminSupplierSnapshot("hotkey").catch(() => null),
    getAdminSupplierSnapshot("oai").catch(() => null),
    getAdminSupplierSnapshot("8088").catch(() => null),
    getAdminSupplierSnapshot("xlink").catch(() => null),
    getAdminSupplierSnapshot("lk999").catch(() => null),
    getManualSupplierVolume().catch(() => ({ totalUsd: "0.0000", updatedAt: null })),
    getCustomSettlementU().catch(() => ({ totalUsd: "0.0000", updatedAt: null })),
    Promise.all(SUPPLIER_PROVIDERS.map(async provider =>
      [provider.id, await listAdminSupplierAccounts(provider.id).catch(() => [])] as const,
    )).then(entries => Object.fromEntries(entries) as Record<SupplierProviderId, AdminSupplierAccountSummary[]>),
    selectedAccount ? getAdminSupplierAccountSnapshot(activeTab, selectedAccount).catch(() => null) : Promise.resolve(null),
  ]);
  const syncIntervals = await readSupplierSyncIntervals().catch(() => ({} as Record<string, number>));
  const syncMinutes = (provider: string) => Math.round((syncIntervals[provider] ?? defaultSyncIntervalSeconds(provider)) / 60);
  const activeAccounts = accountsByProvider[activeTab] ?? [];
  const activeSelectedAccount = selectedAccount && activeAccounts.some(account => account.accountHash === selectedAccount)
    ? selectedAccount : null;
  const activeSnapshot = activeSelectedAccount && selectedSnapshot &&
    (activeTab !== "hotkey" || "members" in selectedSnapshot) ? selectedSnapshot : null;
  const selectedUsername = activeSnapshot?.username ?? null;
  const apihubMaster = activeTab === "apihub" ? selectedUsername : null;
  const bykeyMaster = activeTab === "bykey" ? selectedUsername : null;
  const suppliersPage = await (apihubMaster
    ? getApiHubSupplierAccountPage(apihubMaster, parseApiHubSuppliersPage(params.page))
    : getApiHubSuppliersPage(parseApiHubSuppliersPage(params.page))).catch(() => ({
    suppliers: [], total: 0, page: 1, pageCount: 1, latestFetchedAt: null,
  }));
  const bykeyUsagePage = await (bykeyMaster
    ? getBykeyPersonUsageAccountPage(bykeyMaster, parseBykeyUsagePage(params.page))
    : getBykeyPersonUsagePage(parseBykeyUsagePage(params.page))).catch(() => ({
    people: [], total: 0, page: 1, pageCount: 1, latestFetchedAt: null, fromDate: null, toDate: null, totalUsd: null,
  }));
  const viewResult = <T,>(current: T | null): T | null =>
    activeSnapshot ? activeSnapshot as unknown as T : current;
  const captchaReady = captcha.configured && captcha.proxyConfigured;
  const historyTimeFormat = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });


  const renderHistory = (provider: SupplierProviderId) => {
    const accounts = accountsByProvider[provider] ?? [];
    const current = selectedAccount && accounts.some(account => account.accountHash === selectedAccount)
      ? selectedAccount : null;
    return (
      <div className={styles.accountHistory} title={t("每个总供应商账号的最近一次查询结果都会单独保留，切换后可回看历史账号数据。", "The latest result of each master supplier account is kept, so you can switch back to previous accounts.")}>
        <span className={styles.accountHistoryLabel}>{t("历史总账号", "Account history")}</span>
        <Link className={`${styles.accountChip} ${!current ? styles.accountChipActive : ""}`} href={`${adminPath}/suppliers?tab=${provider}`}>
          {t("当前最新", "Latest")}
        </Link>
        {accounts.map(account => {
          const active = current ? account.accountHash === current : false;
          const date = new Date(account.fetchedAt);
          const label = Number.isFinite(date.getTime()) ? historyTimeFormat.format(date) : account.fetchedAt;
          return (
            <Link key={account.accountHash} className={`${styles.accountChip} ${active ? styles.accountChipActive : ""}`}
              href={`${adminPath}/suppliers?tab=${provider}&account=${account.accountHash}`}>
              <strong>{account.username}</strong>
              <span>{label}</span>
            </Link>
          );
        })}
      </div>
    );
  };

  return (
    <main className={base.page}>
      <div className={base.shell}>
        <AdminNavigation />
        <div className={base.heading}>
          <div>
            <h1>{t("供应商账号查询", "Supplier account lookup")}</h1>
            <p className={base.muted}>
              {t("按供应商平台切换查询未结算刀数与账号列表。后续新增号台或号池时，只需在此页面增加一个标签页。", "Switch between supplier platforms to query unsettled knife USD and account lists. New platforms or pools can be added as additional tabs on this page.")}
            </p>
          </div>
        </div>

        <div className={styles.manualVolumeGrid}>
        <section className={base.card} id="supplier-volume-manual">
          <div className={base.tableHeading}>
            <div>
              <h2>{t("跑量总额 · 自定义历史额度", "Total volume · custom historical amount")}</h2>
              <p className={base.muted}>
                {t("用于补录平台接入前已跑的历史跑量（折合 USD）。该额度会额外计入平台合作页的「累计跑量」和「跑量总额」，不影响各供应商账号的自动累计。", "Use this to record historical volume from before a platform was connected (USD). It is added to the cumulative volume and total volume on the partner page without affecting automatic supplier totals.")}
              </p>
            </div>
          </div>
          {params.volumeError && <FeedbackNotice tone="error" message={localizeMessage(params.volumeError, locale)} clearParams={["volumeError"]} triggerKey={Date.now()} />}
          {params.volumeSaved && <FeedbackNotice tone="success" message={t("自定义历史额度已保存。", "Custom historical amount saved.")} clearParams={["volumeSaved"]} triggerKey={Date.now()} />}
          <AdminActionForm key={`supplier-volume-manual:${manualVolume.totalUsd}:${manualVolume.updatedAt ?? ""}`} action={saveSupplierManualVolumeAction}>
            <div className={base.field}>
              <label htmlFor="supplier-volume-manual-input">{t("历史跑量额度（USD）", "Historical volume (USD)")}</label>
              <input className={base.input} id="supplier-volume-manual-input" name="amount" type="text"
                inputMode="decimal" maxLength={32} autoComplete="off" spellCheck={false}
                defaultValue={manualVolume.totalUsd} placeholder="0.0000" />
            </div>
            <p className={base.muted}>
              {t(`当前自定义额度：$${manualVolume.totalUsd}`, `Current custom amount: $${manualVolume.totalUsd}`)}
            </p>
            <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存自定义额度", "Save custom amount")}</SettingsSubmitButton>
          </AdminActionForm>
        </section>

        <section className={base.card} id="settlement-u-manual">
          <div className={base.tableHeading}>
            <div>
              <h2>{t("结算 U 总额 · 自定义历史额度", "Settled U total · custom historical amount")}</h2>
              <p className={base.muted}>
                {t("用于补录接入前的已结算 U 额度。前台「结算U总额」= 该自定义额度 + 后台已批准提现记录的应结 U 合计。", "Use this to record settled U from before a platform was connected. The public “Settled U total” equals this custom amount plus the 应结 U of all approved withdrawal requests.")}
              </p>
            </div>
          </div>
          {params.settlementError && <FeedbackNotice tone="error" message={localizeMessage(params.settlementError, locale)} clearParams={["settlementError"]} triggerKey={Date.now()} />}
          {params.settlementSaved && <FeedbackNotice tone="success" message={t("结算 U 自定义额度已保存。", "Custom settled U amount saved.")} clearParams={["settlementSaved"]} triggerKey={Date.now()} />}
          <AdminActionForm key={`settlement-u-manual:${customSettlementU.totalUsd}:${customSettlementU.updatedAt ?? ""}`} action={saveSettlementUAction}>
            <div className={base.field}>
              <label htmlFor="settlement-u-manual-input">{t("历史结算额度（U）", "Historical settled amount (U)")}</label>
              <input className={base.input} id="settlement-u-manual-input" name="amount" type="text"
                inputMode="decimal" maxLength={32} autoComplete="off" spellCheck={false}
                defaultValue={customSettlementU.totalUsd} placeholder="0.0000" />
            </div>
            <p className={base.muted}>
              {t(`当前自定义结算额度：${customSettlementU.totalUsd} U`, `Current custom settled amount: ${customSettlementU.totalUsd} U`)}
            </p>
            <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存自定义结算额度", "Save custom settled amount")}</SettingsSubmitButton>
          </AdminActionForm>
        </section>
        </div>

        <section className={base.card} id="supplier-sync-interval">
          <div className={base.tableHeading}>
            <div>
              <h2>{t("自动同步间隔", "Automatic sync interval")}</h2>
              <p className={base.muted}>
                {t("为每个供应商总账号设置后台自动查询的间隔（分钟）。需要打码验证的供应商可调长间隔，减少打码消耗；留空使用默认值（5 分钟或 20 分钟）。保存后下一次同步起生效。", "Set how often each supplier account is queried automatically (minutes). Providers that require captcha solving can use a longer interval to reduce captcha usage; leave blank for the default (5 or 20 minutes). Takes effect from the next sync.")}
              </p>
            </div>
          </div>
          {params.syncError && <FeedbackNotice tone="error" message={localizeMessage(params.syncError, locale)} clearParams={["syncError"]} triggerKey={Date.now()} />}
          {params.syncSaved && <FeedbackNotice tone="success" message={t("同步间隔已保存。", "Sync intervals saved.")} clearParams={["syncSaved"]} triggerKey={Date.now()} />}
          <AdminActionForm key={`supplier-sync-interval:${JSON.stringify(syncIntervals)}`} action={saveSupplierSyncIntervalsAction}>
            <div className={styles.syncGrid}>
              {SUPPLIER_PROVIDERS.map(provider => (
                <div className={base.field} key={provider.id}>
                  <label htmlFor={`supplier-sync-${provider.id}`}>{t(provider.zh, provider.en)}</label>
                  <input
                    className={base.input}
                    id={`supplier-sync-${provider.id}`}
                    name={`interval_${provider.id}`}
                    type="number"
                    min={1}
                    max={1440}
                    step={1}
                    inputMode="numeric"
                    defaultValue={syncMinutes(provider.id)}
                    aria-describedby={`supplier-sync-${provider.id}-hint`}
                  />
                  <span id={`supplier-sync-${provider.id}-hint`} className={base.muted}>
                    {t(`分钟（默认 ${Math.round(defaultSyncIntervalSeconds(provider.id) / 60)}）`, `min (default ${Math.round(defaultSyncIntervalSeconds(provider.id) / 60)})`)}
                  </span>
                </div>
              ))}
            </div>
            <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存同步间隔", "Save sync intervals")}</SettingsSubmitButton>
          </AdminActionForm>
        </section>

        <ProviderTabs
          ariaLabel={t("供应商平台", "Supplier platforms")}
          defaultTab={activeTab}
          tabs={[
            {
              id: "apihub",
              label: t("APIHub", "APIHub"),
              content: (
                <>
                  {renderHistory("apihub")}
                  <section className={base.card} id="apihub-guard-cookie">
                    <div className={base.tableHeading}>
                      <div>
                        <h2>{t("APIHub 验证 Cookie", "APIHub verification cookie")}</h2>
                        <p className={base.muted}>
                          {t("APIHub 要求人机验证时，粘贴浏览器中 apihub.nicoai.store 的 _ok3_ Cookie 值即可恢复服务器查询。", "When APIHub asks for verification, paste the _ok3_ cookie value for apihub.nicoai.store from your browser to restore server-side queries.")}
                        </p>
                      </div>
                      <span className={guardCookie.configured ? base.statusPillOk : base.statusPillOff}>
                        {guardCookie.configured ? t("已配置", "Configured") : t("未配置", "Not configured")}
                      </span>
                    </div>
                    {params.cookieError && <FeedbackNotice tone="error" message={localizeMessage(params.cookieError, locale)} clearParams={["cookieError"]} triggerKey={Date.now()} />}
                    {params.cookieSaved && <FeedbackNotice tone="success" message={t("APIHub 验证 Cookie 已保存。", "APIHub verification cookie saved.")} clearParams={["cookieSaved"]} triggerKey={Date.now()} />}
                    <AdminActionForm key={`apihub-cookie:${guardCookie.configured}:${guardCookie.updatedAt ?? ""}`} action={saveApiHubGuardCookieAction}>
                      <div className={base.field}>
                        <label htmlFor="apihub-guard-cookie-input">{t("_ok3_ Cookie", "_ok3_ cookie")}</label>
                        <input className={base.input} id="apihub-guard-cookie-input" name="cookie" type="password"
                          maxLength={512} autoComplete="off" spellCheck={false}
                          placeholder={guardCookie.configured
                            ? t("已配置，留空保持不变", "Configured. Leave blank to keep it")
                            : t("粘贴 _ok3_ 的值", "Paste the _ok3_ value")} />
                      </div>
                      {guardCookie.configured && (
                        <label className={base.check}>
                          <input type="checkbox" name="clear" />{t("清除已保存的验证 Cookie", "Clear the saved verification cookie")}
                        </label>
                      )}
                      <p className={base.muted}>
                        {t("Cookie 会加密保存，不会显示；服务器每次请求后会自动保存轮换后的新值。获取方式：浏览器开发者工具 → Application → Cookies → apihub.nicoai.store → 复制 _ok3_ 的值。", "The cookie is stored encrypted and never displayed. The server automatically saves each rotated value after every request. To get it, open browser DevTools → Application → Cookies → apihub.nicoai.store → copy the _ok3_ value.")}
                      </p>
                      <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存验证 Cookie", "Save verification cookie")}</SettingsSubmitButton>
                    </AdminActionForm>
                  </section>
                  <section className={base.card}>
                    <ApiHubQuery
                      key={`apihub:${suppliersPage.page}`}
                      endpoint={`${adminPath}/apihub/query`}
                      basePath={`${adminPath}/suppliers`}
                      initialCredentials={credentials}
                      initialSuppliers={suppliersPage.suppliers}
                      initialTotal={suppliersPage.total}
                      initialPage={suppliersPage.page}
                      initialPageCount={suppliersPage.pageCount}
                      initialLatestFetchedAt={suppliersPage.latestFetchedAt}
                      initialResult={viewResult(apihubResult)}
                      accountHash={activeSelectedAccount}
                    />
                  </section>
                  <p className={base.muted}>
                    {t("口径：APIHub 供应商账号「对下结账（给子供应商）」中的全部下游账单，未结算 = max(0, 总供应刀数 − 已结算刀数)。每次拉取都会把完整用户名和刀数加密保存到本站数据库，同时更新绑定账号摘要；金额保留 2–4 位小数；查询失败不会以 0 代替结果。", "Scope: all downstream bills in the supplier’s APIHub “Settle downstream (to sub-suppliers)” view; unsettled = max(0, total supplied − settled). Each pull saves the full usernames and knife USD encrypted in this site’s database and refreshes linked account summaries. Amounts show 2–4 decimal places; a failed query is never reported as zero.")}
                  </p>
                </>
              ),
            },
            {
              id: "bykey",
              label: t("量序云", "Liangxu"),
              content: (
                <>
                  {renderHistory("bykey")}
                  <div className={styles.panelIntro}>
                    <p className={base.muted}>
                      {t("针对量序云（agy.bykey.ai）供应商账号的只读查询。直接请求量序读取未结算刀数，遇到 Cloudflare 验证时才自动用 YesCaptcha 过盾重试；账号密码可加密保存并定时查询。", "A read-only lookup for Liangxu (agy.bykey.ai) supplier accounts. It requests Liangxu directly and only uses YesCaptcha when Cloudflare challenges the request. Credentials can be saved encrypted and queried on a schedule.")}
                    </p>
                    <span className={captchaReady ? base.statusPillOk : base.statusPillOff}>
                      YesCaptcha · {captchaReady ? t("已配置", "Configured") : t("未配置", "Off")}
                    </span>
                  </div>
                  <p className={base.muted}>
                    {t("YesCaptcha 过盾配置已移至站点设置，作为全局公用模块维护。", "YesCaptcha challenge-solver settings now live in Site settings as a shared module.")}{" "}
                    <a href={`${adminPath}/settings?tab=captcha`}>{t("前往站点设置配置", "Open Site settings")}</a>
                  </p>

                  <section className={base.card}>
                    <BykeyQuery configured={captchaReady} basePath={`${adminPath}/suppliers`} initialCredentials={bykeyCredentials} initialResult={viewResult(bykeyResult)} initialUsagePage={bykeyUsagePage} accountHash={activeSelectedAccount} />
                  </section>
                  <p className={base.muted}>
                    {t("流程：先直接请求量序；只有遇到 Cloudflare 验证时才用 YesCaptcha 过盾后重试。加密保存的账号密码每 5 分钟由后台自动查询一次；量序会话 Cookie 和 cf_clearance 不保存、不写日志。YesCaptcha 约每千次 20 点，实际以官网为准。", "Flow: request Liangxu directly first; only use YesCaptcha when Cloudflare challenges the request. Saved encrypted credentials are queried automatically every five minutes. Liangxu session cookies and cf_clearance are never stored or logged. YesCaptcha currently charges about 20 points per 1,000 tasks; refer to its site for current pricing.")}
                  </p>
                </>
              ),
            },
            {
              id: "119",
              label: t("119平台", "119 platform"),
              content: (
                <>
                  {renderHistory("119")}
                  <section className={base.card}>
                    <One19Query initialCredentials={one19Credentials} initialResult={viewResult(one19Result)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：119 平台「子账号财务概览」中全部子账号的模型账单 USD 合计，减去「子账号结算」已付部分（应付 USD − 未付 USD），未结算 = max(0, 模型账单合计 − 已结算)。加密保存的账号密码每 5 分钟由后台自动查询，并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: total model bill USD across all sub-accounts in the 119 sub-account finance overview, minus settled amounts (payable USD minus unpaid USD) from sub-account settlements; unsettled = max(0, total model bill USD − settled). Saved encrypted credentials are queried automatically every five minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "g1",
              label: t("G1平台", "G1 platform"),
              content: (
                <>
                  {renderHistory("g1")}
                  <section className={base.card}>
                    <G1Query initialCredentials={g1Credentials} initialResult={viewResult(g1Result)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：G1 平台「子供应商」消耗总额及每个子供应商的总消耗（上游微单位换算为 USD，保留 4 位小数）。加密保存的账号密码每 5 分钟由后台自动查询；不写日志。", "Scope: G1 platform sub-supplier usage total and each sub-supplier’s total consumption (upstream micro-units converted to USD with 4 decimals). Saved encrypted credentials are queried automatically every five minutes; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "kangaroo",
              label: t("袋鼠总供货商", "Kangaroo supplier"),
              content: (
                <>
                  {renderHistory("kangaroo")}
                  <section className={base.card}>
                    <KangarooQuery initialCredentials={kangarooCredentials} initialResult={viewResult(kangarooResult)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：袋鼠总供货商「子供应商用量汇总」最近 30 天全部子供应商的原价金额合计及每个子供应商的原价金额（保留 4 位小数）。加密保存的账号密码每 5 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: Kangaroo supplier last-30-day original amount total across all sub-suppliers and each sub-supplier’s original amount from the usage summary (4 decimals). Saved encrypted credentials are queried automatically every five minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "supper",
              label: t("Supper 总供应商", "Supper supplier"),
              content: (
                <>
                  {renderHistory("supper")}
                  <section className={base.card}>
                    <SupperQuery initialCredentials={supperCredentials} initialResult={viewResult(supperResult)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：Supper 总供应商「供应商列表」最近 30 天全部子供应商的使用金额合计及每个子供应商的使用金额（保留 4 位小数）。加密保存的账号密码每 5 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: Supper supplier last-30-day usage total across all sub-vendors and each sub-vendor’s usage from the vendor list (4 decimals). Saved encrypted credentials are queried automatically every five minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "tmd",
              label: t("TMD 总供应商", "TMD supplier"),
              content: (
                <>
                  {renderHistory("tmd")}
                  <section className={base.card}>
                    <TmdQuery initialCredentials={tmdCredentials} initialResult={viewResult(tmdResult)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：TMD 总供应商「子供应商用量」最近 30 天全部子供应商的使用金额合计及每个子供应商的使用金额（保留 4 位小数）。加密保存的账号密码每 5 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: TMD supplier last-30-day usage total across all sub-vendors and each sub-vendor’s usage (4 decimals). Saved encrypted credentials are queried automatically every five minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "nonoapi",
              label: t("NonoAPI 总供应商", "NonoAPI supplier"),
              content: (
                <>
                  {renderHistory("nonoapi")}
                  <section className={base.card}>
                    <NonoapiQuery initialCredentials={nonoapiCredentials} initialResult={viewResult(nonoapiResult)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：NonoAPI 总供应商「子站树」中全部下级子账号（层级 ≥ 1）的消耗金额合计及每个子账号的消耗金额（保留 4 位小数）。加密保存的账号密码每 5 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: NonoAPI supplier subsite tree usage total across all downstream sub-accounts (tier ≥ 1) and each sub-account’s usage (4 decimals). Saved encrypted credentials are queried automatically every five minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "hotkey",
              label: t("Hotkey 总供应商", "Hotkey supplier"),
              content: (
                <>
                  {renderHistory("hotkey")}
                  <section className={base.card}>
                    <HotkeyQuery initialCredentials={hotkeyCredentials} initialResult={viewResult(hotkeyResult)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：Hotkey 总供应商管理账号下的子账号列表，汇总总跑量、已结算和可结算金额（保留 4 位小数）。加密保存的账号密码每 20 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: subaccounts under a Hotkey manager account with total usage, settled and settleable amounts (4 decimals). Saved encrypted credentials are queried automatically every 20 minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "oai",
              label: t("OAI 总供应商", "OAI supplier"),
              content: (
                <>
                  {renderHistory("oai")}
                  <section className={base.card}>
                    <OaiQuery initialCredentials={oaiCredentials} initialResult={viewResult(oaiResult)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：OAI 平台（k.hotkey.top）管理账号下的成员账号，汇总总跑量、待结算跑量、已付款金额和提现/结算记录（金额保留 4 位小数）。加密保存的账号密码每 20 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: member accounts under an OAI platform (k.hotkey.top) admin account, summarising total usage, pending usage, paid amounts and withdrawal/settlement records (4 decimals). Saved encrypted credentials are queried automatically every 20 minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "xlink",
              label: t("Xlink 总供应商", "Xlink supplier"),
              content: (
                <>
                  {renderHistory("xlink")}
                  <section className={base.card}>
                    <XlinkQuery initialCredentials={xlinkCredentials} initialResult={viewResult(xlinkResult)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：Xlink 平台（paofu.run）管理账号下的下级账号，汇总下级跑量消耗和提现参考数据（金额保留 4 位小数）。加密保存的账号密码每 20 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: child accounts under an Xlink platform (paofu.run) admin account, summarising child usage and withdrawal reference data (4 decimals). Saved encrypted credentials are queried automatically every 20 minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "lk999",
              label: t("lk999 总供应商", "lk999 supplier"),
              content: (
                <>
                  {renderHistory("lk999")}
                  <section className={base.card}>
                    <Lk999Query initialCredentials={lk999Credentials} initialResult={viewResult(lk999Result)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：lk999 平台（token.lk999.ai）管理账号下的下级账号，汇总下级余额、近 7 天与累计消耗以及提现余额（金额保留 4 位小数）。加密保存的账号密码每 20 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: sub-accounts under an lk999 platform (token.lk999.ai) admin account, summarising sub-account balances, 7-day and lifetime usage, and withdrawal balance (4 decimals). Saved encrypted credentials are queried automatically every 20 minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
            {
              id: "8088",
              label: t("8088 总供货商", "8088 supplier"),
              content: (
                <>
                  {renderHistory("8088")}
                  <section className={base.card}>
                    <Gateway8088Query initialCredentials={gateway8088Credentials} initialResult={viewResult(gateway8088Result)} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：8088 平台（202.189.12.178:8088）管理账号下的成员账号，汇总成员消耗、账号数量和概览成本（金额保留 4 位小数）。加密保存的账号密码每 20 分钟由后台自动查询并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: member accounts under an 8088 platform (202.189.12.178:8088) admin account, summarising member cost, account counts and overview cost (4 decimals). Saved encrypted credentials are queried automatically every 20 minutes and refresh matching member binding summaries; credentials are never logged.")}
                  </p>
                </>
              ),
            },
          ]}
        />
      </div>
    </main>
  );
}
