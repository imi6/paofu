import { LoginForm } from "@/app/member-auth/login-form";
import { BinanceIcon, OkxIcon, UsdtBadge, WalletIcon } from "./payout-guides";
import { Icon } from "./portal-icons";
import { getI18n } from "@/lib/i18n-server";
import { memberDestination } from "@/lib/members";
import { getTelegramAccountConfig } from "@/lib/runtime-settings";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getPortalRegistration } from "./portal-shell";
import styles from "./member-login.module.css";

export async function MemberLogin({
  next,
  initialRegister = false,
}: {
  next: string;
  initialRegister?: boolean;
}) {
  const [{ t }, telegram, registration] = await Promise.all([
    getI18n(),
    getTelegramAccountConfig(),
    getPortalRegistration(),
  ]);
  const siteKey = telegram || registration.localEnabled ? await turnstileSiteKey() : null;
  const heading = registration.registrationOpen
    ? t("会员登录 / 新用户注册", "Member sign-in & registration")
    : t("会员登录", "Member sign-in");

  const guideSteps = [
    {
      num: "01",
      title: t("一键登录或注册专属账号", "Sign in or create an account"),
      desc: telegram
        ? t(
            `支持 @${telegram.username} 机器人免密验证（首次验证自动创建账号），或注册本站会员账号。绑定通过后也可用 #账号标识 登录。`,
            `Sign in password-free via @${telegram.username} (first-time verification creates an account automatically) or register a local username.`,
          )
        : t(
            "使用本站会员名与独立密码注册或登录。账号绑定获批后，也可直接使用 #号台账号标识 快捷登录。",
            "Register or sign in with a dedicated site username and password. Approved linked accounts can also sign in with #AccountID.",
          ),
    },
    {
      num: "02",
      title: t("绑定本人 USDT 收款方式", "Link your USDT payout method"),
      desc: t(
        "首次进入后支持绑定币安 UID、欧易 OKX UID 或 BSC / Tron 链上地址，内置完整新手交易所图文注册教程。",
        "Link your Binance UID, OKX UID, or BSC / Tron wallet address—complete step-by-step exchange guides are built right in.",
      ),
    },
    {
      num: "03",
      title: t("自助领号 · T+0 随时结算提现", "Claim seats · T+0 payouts"),
      desc: t(
        "开放号池即领即跑，累计用量实时同步不冻结；可随时提交提现申请，每天中午 12:00–16:00 集中审核打款。",
        "Claim open seats immediately with live usage tracking and zero freeze. Request withdrawals anytime; payouts run daily 12:00–16:00.",
      ),
    },
  ];

  return (
    <div className={styles.authBento} aria-label={heading}>
      <section className={styles.panel}>
        {!telegram && !registration.localEnabled ? (
          <div className={styles.unavailableBox}>
            <h2>{heading}</h2>
            <p className={styles.note}>
              {t("本站尚未开放 Telegram 或本地会员登录，请联系站点管理员。", "Sign-in and registration are currently unavailable. Please contact the site administrator.")}
            </p>
          </div>
        ) : (
          <LoginForm
            key={initialRegister && registration.registrationOpen ? "register" : "login"}
            next={memberDestination(next)}
            bot={telegram?.username}
            local={registration.localEnabled}
            registration={registration}
            initialRegister={initialRegister}
            siteKey={siteKey}
          />
        )}
      </section>

      <aside className={styles.guideCard} aria-labelledby="member-onboarding-guide-title">
        <div className={styles.guideTop}>
          <div className={styles.guideHeadRow}>
            <span className={styles.guideEyebrow}>
              <span className={styles.guideEyebrowDot} aria-hidden="true" />
              {t("NEW MEMBER GUIDE", "NEW MEMBER GUIDE")}
            </span>
            <UsdtBadge />
          </div>
          <h3 id="member-onboarding-guide-title">
            {t("新用户 3 步快速上手", "3-Step New Member Quickstart")}
          </h3>
          <p className={styles.guideLead}>
            {t("最快 1 分钟即可完成账号开通、收款配置与号台接入。", "Get set up with account access, payout binding and seat claims in under a minute.")}
          </p>

          <ol className={styles.guideSteps}>
            {guideSteps.map((item) => (
              <li key={item.num}>
                <span className={styles.guideStepNum} aria-hidden="true">{item.num}</span>
                <div>
                  <strong>{item.title}</strong>
                  <p>{item.desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className={styles.guideBottom}>
          <div className={styles.payoutPreview}>
            <span className={styles.payoutPreviewLabel}>{t("支持结算渠道", "Supported payouts")}</span>
            <div className={styles.payoutPreviewChips}>
              <span><BinanceIcon size={20} />{t("币安 UID", "Binance")}</span>
              <span><OkxIcon size={20} />{t("欧易 OKX", "OKX")}</span>
              <span><WalletIcon size={20} />{t("链上钱包", "On-chain")}</span>
            </div>
          </div>

          <p className={styles.securityNotice}>
            <Icon name="shield" size={15} />
            <span>
              {telegram
                ? t(
                    `安全提醒：Telegram 登录仅填写 @${telegram.username} 发来的 8 位本站码，切勿输入 Telegram 官方登录码、外部密码或钱包私钥。`,
                    `Security: Only enter the 8-digit site code from @${telegram.username}. Never enter a Telegram login code, external password or private key.`,
                  )
                : t(
                    "安全提醒：请使用本站独立密码登录，本站绝不索要任何交易所密码、短信验证码或钱包私钥。",
                    "Security: Use a dedicated site password. We never ask for exchange passwords, SMS codes or wallet private keys.",
                  )}
            </span>
          </p>
        </div>
      </aside>
    </div>
  );
}

export async function MemberLogout() {
  const { t } = await getI18n();
  return (
    <form action="/member-auth" method="post">
      <button className={styles.logout} type="submit" name="action" value="logout">
        {t("退出登录", "Sign out")}
      </button>
    </form>
  );
}
