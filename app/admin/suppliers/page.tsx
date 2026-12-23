import { requireAdminPage } from "@/lib/admin-access";
import { getApiHubCredentialsSummary } from "@/lib/admin-apihub-credentials";
import { getSupplierCredentialsSummary } from "@/lib/admin-supplier-credentials";
import { getAdminSupplierSnapshot } from "@/lib/admin-supplier-snapshots";
import { getApiHubGuardCookieSummary } from "@/lib/apihub-guard-cookie";
import { getApiHubSuppliersPage, parseApiHubSuppliersPage } from "@/lib/apihub-suppliers";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { getYesCaptchaSettingsForm } from "@/lib/yescaptcha-settings";
import { ApiHubQuery } from "../apihub/query-form";
import { AdminActionForm } from "../admin-action-form";
import { BykeyQuery } from "../bykey/query-form";
import { One19Query } from "./one19-query-form";
import { saveYesCaptchaSettingsAction } from "../bykey/settings-actions";
import { saveApiHubGuardCookieAction } from "../apihub/cookie-actions";
import { AdminNavigation } from "../nav";
import { SettingsSubmitButton } from "../settings/submit-button";
import base from "../admin.module.css";
import styles from "./suppliers.module.css";
import { ProviderTabs } from "./provider-tabs";
import { resolveSupplierProvider } from "./providers";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function SuppliersPage({ searchParams }: {
  searchParams: Promise<{ tab?: string | string[]; page?: string | string[]; captchaSaved?: string; captchaError?: string; cookieSaved?: string; cookieError?: string }>;
}) {
  await requireAdminPage();
  const [{ locale, t }, params, adminPath, credentials, captcha, guardCookie,
    bykeyCredentials, one19Credentials, bykeyResult, one19Result] = await Promise.all([
    getI18n(),
    searchParams,
    getRequestAdminPath(),
    getApiHubCredentialsSummary(),
    getYesCaptchaSettingsForm(),
    getApiHubGuardCookieSummary(),
    getSupplierCredentialsSummary("bykey").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getSupplierCredentialsSummary("119").catch(() => ({ configured: false, usernameMasked: "", updatedAt: null })),
    getAdminSupplierSnapshot("bykey").catch(() => null),
    getAdminSupplierSnapshot("119").catch(() => null),
  ]);
  const suppliersPage = await getApiHubSuppliersPage(parseApiHubSuppliersPage(params.page)).catch(() => ({
    suppliers: [], total: 0, page: 1, pageCount: 1, latestFetchedAt: null,
  }));
  const activeTab = resolveSupplierProvider(params.tab);
  const captchaReady = captcha.configured && captcha.proxyConfigured;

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

        <ProviderTabs
          ariaLabel={t("供应商平台", "Supplier platforms")}
          defaultTab={activeTab}
          tabs={[
            {
              id: "apihub",
              label: t("APIHub", "APIHub"),
              content: (
                <>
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
                    {params.cookieError && <p className={base.error} role="alert">{localizeMessage(params.cookieError, locale)}</p>}
                    {params.cookieSaved && <p className={base.notice} role="status">{t("APIHub 验证 Cookie 已保存。", "APIHub verification cookie saved.")}</p>}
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
                  <div className={styles.panelIntro}>
                    <p className={base.muted}>
                      {t("针对量序云（agy.bykey.ai）供应商账号的只读查询。直接请求量序读取未结算刀数，遇到 Cloudflare 验证时才自动用 YesCaptcha 过盾重试；账号密码可加密保存并定时查询。", "A read-only lookup for Liangxu (agy.bykey.ai) supplier accounts. It requests Liangxu directly and only uses YesCaptcha when Cloudflare challenges the request. Credentials can be saved encrypted and queried on a schedule.")}
                    </p>
                    <span className={captchaReady ? base.statusPillOk : base.statusPillOff}>
                      YesCaptcha · {captchaReady ? t("已配置", "Configured") : t("未配置", "Off")}
                    </span>
                  </div>

                  <section className={base.card} id="yescaptcha-settings">
                    <div className={base.tableHeading}>
                      <div>
                        <h2>{t("YesCaptcha 配置", "YesCaptcha settings")}</h2>
                        <p className={base.muted}>
                          {t("仅在量序返回 Cloudflare 验证时才调用 YesCaptcha 过盾。", "YesCaptcha is only called when Liangxu returns a Cloudflare challenge.")}
                        </p>
                      </div>
                      <span className={captchaReady ? base.statusPillOk : base.statusPillOff}>
                        {captchaReady ? t("已保存", "Saved") : captcha.configured ? t("缺少代理", "Proxy missing") : t("待配置", "Not configured")}
                      </span>
                    </div>
                    {params.captchaError && <p className={base.error} role="alert">{localizeMessage(params.captchaError, locale)}</p>}
                    {params.captchaSaved && <p className={base.notice} role="status">{t("过盾配置已加密保存。", "Challenge settings saved encrypted.")}</p>}
                    <AdminActionForm key={`yescaptcha:${captcha.configured}:${captcha.proxyConfigured}:${captcha.node}`} action={saveYesCaptchaSettingsAction}>
                      <div className={base.grid}>
                        <div className={base.field}>
                          <label htmlFor="yescaptcha-client-key">{t("YesCaptcha Client Key", "YesCaptcha Client Key")}</label>
                          <input className={base.input} id="yescaptcha-client-key" name="clientKey" type="password"
                            maxLength={500} autoComplete="new-password" spellCheck={false}
                            placeholder={captcha.configured ? t("已配置，留空保持不变", "Configured. Leave blank to keep it") : t("输入 YesCaptcha Client Key", "Enter the YesCaptcha Client Key")} />
                        </div>
                        <div className={base.field}>
                          <label htmlFor="yescaptcha-proxy">{t("过盾代理", "Solver proxy")}</label>
                          <input className={base.input} id="yescaptcha-proxy" name="proxy" type="password"
                            maxLength={1000} autoComplete="new-password" spellCheck={false}
                            placeholder={captcha.proxyConfigured ? t("已配置，留空保持不变", "Configured. Leave blank to keep it") : t("公网代理 http:// 或 socks5://", "Public proxy http:// or socks5://")} />
                        </div>
                        <div className={base.field}>
                          <label htmlFor="yescaptcha-node">{t("YesCaptcha 接口节点", "YesCaptcha API node")}</label>
                          <select className={base.select} id="yescaptcha-node" name="node" defaultValue={captcha.node}>
                            <option value="intl">{t("国际节点 · api.yescaptcha.com", "International · api.yescaptcha.com")}</option>
                            <option value="cn">{t("国内节点 · cn.yescaptcha.com", "China · cn.yescaptcha.com")}</option>
                          </select>
                        </div>
                      </div>
                      {captcha.configured && (
                        <label className={base.check}>
                          <input type="checkbox" name="clear" />{t("清除已保存的过盾配置", "Clear the saved challenge settings")}
                        </label>
                      )}
                      <p className={base.muted}>{t("Client Key 和过盾代理会加密保存；修改时留空会保留原值。", "The Client Key and solver proxy are stored encrypted. Leave a field blank to keep its current value.")}</p>
                      <p className={base.muted}>{t("YesCaptcha 的 CloudFlareTaskS3 必须使用公网代理，过盾得到的 cf_clearance 与该代理出口绑定；同一个代理也会用于量序请求，不能留空。", "YesCaptcha's CloudFlareTaskS3 requires a public proxy. The returned cf_clearance is bound to that proxy's exit IP, and the same proxy is reused for Liangxu requests, so it cannot be blank.")}</p>
                      <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存配置", "Save settings")}</SettingsSubmitButton>
                    </AdminActionForm>
                  </section>

                  <section className={base.card}>
                    <BykeyQuery configured={captchaReady} initialCredentials={bykeyCredentials} initialResult={bykeyResult} />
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
                  <section className={base.card}>
                    <One19Query initialCredentials={one19Credentials} initialResult={one19Result} />
                  </section>
                  <p className={base.muted}>
                    {t("口径：119 平台「子账号财务概览」中全部子账号的模型账单 USD 合计，减去「子账号结算」已付部分（应付 USD − 未付 USD），未结算 = max(0, 模型账单合计 − 已结算)。加密保存的账号密码每 5 分钟由后台自动查询，并刷新匹配的会员绑定账号摘要；不写日志。", "Scope: total model bill USD across all sub-accounts in the 119 sub-account finance overview, minus settled amounts (payable USD minus unpaid USD) from sub-account settlements; unsettled = max(0, total model bill USD − settled). Saved encrypted credentials are queried automatically every five minutes and refresh matching member binding summaries; credentials are never logged.")}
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
