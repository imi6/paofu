import { getI18n } from "@/lib/i18n-server";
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

export async function SettlementProfile({ memberId, profile, onboarding, next }: SettlementProfileProps) {
  const { t } = await getI18n();
  const saveAction = onboarding
    ? bindAddressAction.bind(null, memberId, next)
    : saveProfileAction.bind(null, memberId);
  const summary = [
    profile.binanceUid && `${t("币安 UID", "Binance UID")} •••• ${profile.binanceUid.slice(-4)}`,
    (profile.bscAddress || profile.tronAddress) && t("已设置链上地址", "On-chain address set"),
    (profile.alipay || profile.wechat) && t("已上传收款码", "QR code uploaded"),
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
            <span className={styles.stepMarker}>2</span>{t("填写币安 UID", "Binance UID")}
          </li>
          <li data-state="pending">
            <span className={styles.stepMarker}>3</span>{t("领号与对账", "Claim & bills")}
          </li>
        </ol>
      )}
      {onboarding ? (
        <h1 id="settlement-heading">{t("绑定币安 UID", "Add your Binance UID")}</h1>
      ) : (
        <h2 id="settlement-heading">{t("收款信息", "Payout details")}</h2>
      )}
      <p className={styles.summary} role="status">{summary || t("待补充", "Not set up yet")}</p>
      <p id="payout-requirement">
        {onboarding ? t(
          "领号、绑定号台账号和对账前，请先填写本人的币安 UID。BSC 和 Tron 收款地址选填。",
          "Enter your Binance UID before claiming a seat, linking an account or reviewing bills. BSC and Tron addresses are optional.",
        ) : t(
          "币安 UID 必填。BSC 和 Tron 地址、收款码均为选填。",
          "Your Binance UID is required. BSC and Tron addresses and payment QR codes are optional.",
        )}
      </p>
      <ProfileForm
        key={`${memberId}:${onboarding}`}
        onboarding={onboarding}
        profile={profile}
        maxBytes={maxQrBytes}
        saveAction={saveAction}
      />
      <p className={styles.notice}>
        <Icon name="shield" size={16} />
        <span>
          {onboarding ? t(
            "仅填写本人的币安 UID 和公开收款信息，切勿提交私钥或助记词。",
            "Use only your own Binance UID and public payout details. Never enter a private key or recovery phrase.",
          ) : t(
            "本站只保存资料，不会发起付款。只填写本人的公开收款信息，切勿提交私钥、助记词、密码、验证码或登录二维码。",
            "This site only stores your details and does not send payments. Use only your own public payout details. Never submit private keys, recovery phrases, passwords, verification codes, or sign-in QR codes.",
          )}
        </span>
      </p>
    </section>
  );
}
