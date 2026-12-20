import { requireAdminPage } from "@/lib/admin-access";
import { localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getYesCaptchaSettingsForm } from "@/lib/yescaptcha-settings";
import { AdminActionForm } from "../admin-action-form";
import { AdminNavigation } from "../nav";
import { SettingsSubmitButton } from "../settings/submit-button";
import styles from "../admin.module.css";
import { BykeyQuery } from "./query-form";
import { saveYesCaptchaSettingsAction } from "./settings-actions";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function BykeyPage({ searchParams }: {
  searchParams: Promise<{ captchaSaved?: string; captchaError?: string }>;
}) {
  await requireAdminPage();
  const [{ locale, t }, params, captcha] = await Promise.all([getI18n(), searchParams, getYesCaptchaSettingsForm()]);
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("量序云 未结算刀数", "Liangxu unsettled knife USD")}</h1>
            <p className={styles.muted}>
              {t("针对量序云（agy.bykey.ai）供应商账号的只读查询。输入量序账号密码，自动过 Cloudflare 5 秒盾并获取未结算刀数。", "A read-only lookup for Liangxu (agy.bykey.ai) supplier accounts. Enter the Liangxu username and password to pass the Cloudflare challenge and retrieve unsettled knife USD.")}
            </p>
          </div>
          <span className={captcha.configured ? styles.statusPillOk : styles.statusPillOff}>
            YesCaptcha · {captcha.configured ? t("已配置", "Configured") : t("未配置", "Off")}
          </span>
        </div>

        <section className={styles.card} id="yescaptcha-settings">
          <div className={styles.tableHeading}>
            <div>
              <h2>{t("YesCaptcha 过盾配置", "YesCaptcha challenge settings")}</h2>
              <p className={styles.muted}>
                {t("量序使用 Cloudflare 5 秒盾，需通过 YesCaptcha CloudFlareTaskS3 过盾。代理必须为公网 HTTP 或 SOCKS5 代理；后续登录量序会继续使用同一代理和出口 IP。", "Liangxu uses a Cloudflare 5-second challenge, solved with YesCaptcha CloudFlareTaskS3. The proxy must be a public HTTP or SOCKS5 proxy; the following Liangxu login uses the same proxy and egress IP.")}
              </p>
            </div>
            <span className={captcha.configured ? styles.statusPillOk : styles.statusPillOff}>
              {captcha.configured ? t("已保存", "Saved") : t("待配置", "Not configured")}
            </span>
          </div>
          {params.captchaError && <p className={styles.error} role="alert">{localizeMessage(params.captchaError, locale)}</p>}
          {params.captchaSaved && <p className={styles.notice} role="status">{t("过盾配置已加密保存。", "Challenge settings saved encrypted.")}</p>}
          <AdminActionForm key={`yescaptcha:${captcha.configured}:${captcha.node}`} action={saveYesCaptchaSettingsAction}>
            <div className={styles.grid}>
              <div className={styles.field}>
                <label htmlFor="yescaptcha-client-key">{t("YesCaptcha Client Key", "YesCaptcha Client Key")}</label>
                <input className={styles.input} id="yescaptcha-client-key" name="clientKey" type="password"
                  maxLength={500} autoComplete="new-password" spellCheck={false}
                  placeholder={captcha.configured ? t("已配置，留空保持不变", "Configured. Leave blank to keep it") : t("输入 YesCaptcha Client Key", "Enter the YesCaptcha Client Key")} />
              </div>
              <div className={styles.field}>
                <label htmlFor="yescaptcha-node">{t("YesCaptcha 接口节点", "YesCaptcha API node")}</label>
                <select className={styles.select} id="yescaptcha-node" name="node" defaultValue={captcha.node}>
                  <option value="intl">{t("国际节点 · api.yescaptcha.com", "International · api.yescaptcha.com")}</option>
                  <option value="cn">{t("国内节点 · cn.yescaptcha.com", "China · cn.yescaptcha.com")}</option>
                </select>
              </div>
            </div>
            <div className={styles.field}>
              <label htmlFor="yescaptcha-proxy">{t("过盾代理（含账号密码时请用 http://）", "Solver proxy (use http:// when credentials are required)")}</label>
              <input className={styles.input} id="yescaptcha-proxy" name="proxy" type="password"
                maxLength={1000} autoComplete="new-password" spellCheck={false}
                placeholder={captcha.configured ? t("已配置，留空保持不变", "Configured. Leave blank to keep it") : "http://user:pass@host:port 或 socks5://host:port"} />
              <p className={styles.muted}>{t("支持 http://（可带账号密码）或 socks5://（不带账号密码），必须带端口且不能是本机或内网地址。", "Supports http:// (credentials optional) or socks5:// (no credentials). A port is required; private or local addresses are rejected.")}</p>
            </div>
            {captcha.configured && (
              <label className={styles.check}>
                <input type="checkbox" name="clear" />{t("清除已保存的过盾配置", "Clear the saved challenge settings")}
              </label>
            )}
            <p className={styles.muted}>{t("Client Key 和代理地址会以加密形式保存；留空会保留原值。修改代理后需要重新过盾。", "The Client Key and proxy are stored encrypted; leave a field blank to keep the current value. Changing the proxy requires a fresh challenge solve.")}</p>
            <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存过盾配置", "Save challenge settings")}</SettingsSubmitButton>
          </AdminActionForm>
        </section>

        <section className={styles.card}>
          <BykeyQuery configured={captcha.configured} />
        </section>
        <p className={styles.muted}>
          {t("流程：量序账号密码只在过盾成功后提交给量序；量序登录、量序密码、Cookie 和 cf_clearance 均不保存、不写日志。YesCaptcha 约每千次 20 点，实际以官网为准。", "Flow: Liangxu credentials are sent only after the challenge is solved. Liangxu credentials, session cookies and cf_clearance are never stored or logged. YesCaptcha currently charges about 20 points per 1,000 tasks; refer to its site for current pricing.")}
        </p>
      </div>
    </main>
  );
}
