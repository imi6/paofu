import { LoginForm } from "@/app/member-auth/login-form";
import { getI18n } from "@/lib/i18n-server";
import { localMembersEnabled, memberDestination } from "@/lib/members";
import { getTelegramAccountConfig } from "@/lib/runtime-settings";
import { turnstileSiteKey } from "@/lib/turnstile";
import styles from "./member-login.module.css";

export async function MemberLogin({ next }: { next: string }) {
  const { t } = await getI18n();
  const telegram = await getTelegramAccountConfig();
  const local = localMembersEnabled();
  const siteKey = telegram || local ? await turnstileSiteKey() : null;
  return (
    <section className={styles.panel} aria-label={t("本站会员登录", "Site member sign-in")}>
      <h2>{t("会员登录", "Member sign-in")}</h2>
      {telegram ? (
        <p className={styles.note}>{t(
          `使用 Telegram 登录时，「本站验证码」一栏只填 @${telegram.username} 私聊发来的 8 位本站码。请勿输入 Telegram 登录码、密码或其他平台凭据。`,
          `For Telegram sign-in, enter only the 8-digit code sent privately by @${telegram.username} in the site verification code field. Never enter a Telegram login code, password, or credentials for another service.`,
        )}</p>
      ) : (
        <p className={styles.note}>{t("本站尚未配置 Telegram，暂时无法使用 Telegram 登录。", "Telegram sign-in is unavailable because this site has not set it up yet.")}</p>
      )}
      {telegram || local ? (
        <LoginForm next={memberDestination(next)} bot={telegram?.username} local={local} siteKey={siteKey} />
      ) : (
        <p className={styles.help}>{t("本地会员注册与登录也未开放，请联系站点管理员。", "Local registration and sign-in are also unavailable. Please contact the site administrator.")}</p>
      )}
    </section>
  );
}

export async function MemberLogout() {
  const { t } = await getI18n();
  return (
    <form action="/member-auth" method="post">
      <button className={styles.logout} type="submit" name="action" value="logout">{t("退出登录", "Sign out")}</button>
    </form>
  );
}
