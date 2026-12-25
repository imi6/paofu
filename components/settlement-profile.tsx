import { getI18n } from "@/lib/i18n-server";
import { getPayoutMethodSettings } from "@/lib/payout-method-settings";
import { maxQrBytes, type SettlementInfo } from "@/lib/settlement-profile";
import { bindAddressAction, saveProfileAction } from "@/app/member-profile/actions";
import { ProfileForm } from "@/app/member-profile/profile-form";
import { Icon } from "./portal-icons";
import styles from "./settlement-profile.module.css";

type SettlementProfileProps = {
  memberId: string;
  profile: SettlementInfo;
  onboarding: boolean;
  next: string;
};

function maskedId(id: string) {
  return id.length > 4 ? `•••• ${id.slice(-4)}` : "••••";
}

export async function SettlementProfile({ memberId, profile, onboarding, next }: SettlementProfileProps) {
  const [{ t }, payoutMethods] = await Promise.all([getI18n(), getPayoutMethodSettings()]);
  const saveAction = onboarding
    ? bindAddressAction.bind(null, memberId, next)
    : saveProfileAction.bind(null, memberId);
  const { payoutMethod, bscAddress, tronAddress } = profile;
  const hasQr = (payoutMethods.alipayEnabled && profile.alipay) || (payoutMethods.wechatEnabled && profile.wechat);
  const summary = [
    payoutMethod === "wallet" && t("冷钱包", "Cold wallet"),
    payoutMethod === "wallet" && [bscAddress && "BSC", tronAddress && "Tron"].filter(Boolean).join(" / "),
    payoutMethod === "binance" && `${t("币安 ID", "Binance ID")} ${maskedId(profile.binanceUid)} · ${t("用户名", "Username")} ${profile.binanceUsername}`,
    payoutMethod === "okx" && `${t("欧易 ID", "OKX ID")} ${maskedId(profile.okxId)}`,
    !payoutMethod && (bscAddress || tronAddress
      ? t("原收款地址待确认", "Confirm your saved wallet address")
      : t("待绑定", "Not linked yet")),
    hasQr && t("已上传收款码", "QR code uploaded"),
  ].filter(Boolean).join(" · ");

  return (
    <section id="settlement-profile" className={onboarding ? `${styles.card} ${styles.onboarding}` : styles.card} aria-labelledby="settlement-heading">
      {onboarding && (
        <ol className={styles.stepper} aria-label={t("开通步骤", "Onboarding steps")}>
          <li data-state="done">
            <span className={styles.stepMarker} role="img" aria-label={t("已完成", "Completed")}><Icon name="check" size={16} /></span>
            {t("登录账号", "Sign in")}
          </li>
          <li data-state="active" aria-current="step">
            <span className={styles.stepMarker}>2</span>{t("收款信息", "Payout details")}
          </li>
          <li data-state="pending">
            <span className={styles.stepMarker}>3</span>{t("领号与对账", "Claim & bills")}
          </li>
        </ol>
      )}
      {onboarding ? (
        <h1 id="settlement-heading">{t("绑定收款方式", "Link a payout method")}</h1>
      ) : (
        <h2 id="settlement-heading">{t("收款设置", "Payout settings")}</h2>
      )}
      <p className={styles.summary} role="status">{summary}</p>
      {!onboarding && <p id="payout-replacement">{t(
        "切换并保存后，新收款方式将替换原方式。",
        "Saving a different payout method replaces the current one.",
      )}</p>}
      <ProfileForm
        key={`${memberId}:${onboarding}:${payoutMethods.alipayEnabled}:${payoutMethods.wechatEnabled}`}
        onboarding={onboarding}
        profile={profile}
        maxBytes={maxQrBytes}
        allowAlipay={payoutMethods.alipayEnabled}
        allowWechat={payoutMethods.wechatEnabled}
        saveAction={saveAction}
      />
      <p className={styles.notice}>
        <Icon name="shield" size={16} />
        <span>
          {onboarding ? t(
            "只填写本人的公开收款信息，切勿提交私钥或助记词。",
            "Use only your own public payout details. Never enter a private key or recovery phrase.",
          ) : t(
            "本站只保存资料，不会发起付款。只填写本人的公开收款信息，切勿提交私钥、助记词、密码、验证码或登录二维码。",
            "This site only stores your details and does not send payments. Use only your own public payout details. Never submit private keys, recovery phrases, passwords, verification codes, or sign-in QR codes.",
          )}
        </span>
      </p>
    </section>
  );
}
