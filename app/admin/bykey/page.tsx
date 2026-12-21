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
              <h2>{t("YesCaptcha 配置", "YesCaptcha settings")}</h2>
              <p className={styles.muted}>
                {t("查询量序账单前会自动完成 Cloudflare 验证。", "Cloudflare verification runs automatically before Liangxu bills are queried.")}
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
            {captcha.configured && (
              <label className={styles.check}>
                <input type="checkbox" name="clear" />{t("清除已保存的过盾配置", "Clear the saved challenge settings")}
              </label>
            )}
            <p className={styles.muted}>{t("Client Key 会加密保存；修改时留空会保留原值。", "The Client Key is stored encrypted. Leave it blank to keep the current value.")}</p>
            <p className={styles.muted}>{t("过盾查询无需填写代理，将直接使用服务器网络访问 YesCaptcha 和量序；保存配置会同时清除此前保存的代理。", "No proxy is needed: the server connects directly to YesCaptcha and Liangxu. Saving clears any previously stored proxy.")}</p>
            <SettingsSubmitButton pendingLabel={t("保存中…", "Saving…")}>{t("保存配置", "Save settings")}</SettingsSubmitButton>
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
