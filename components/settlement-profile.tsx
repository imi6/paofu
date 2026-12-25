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
    payoutMethod === "wallet" && t("链上钱包", "On-chain wallet"),
    payoutMethod === "wallet" && [bscAddress && "BSC", tronAddress && "Tron"].filter(Boolean).join(" / "),
    payoutMethod === "binance" && `${t("币安 UID", "Binance UID")} ${maskedId(profile.binanceUid)}${profile.binanceUsername ? ` · ${profile.binanceUsername}` : ""}`,
    payoutMethod === "okx" && `${t("欧易 UID", "OKX UID")} ${maskedId(profile.okxId)}`,
    !payoutMethod && (bscAddress || tronAddress
      ? t("原收款地址待确认", "Confirm your saved wallet address")
      : t("待绑定", "Not linked yet")),
    hasQr && t("已上传收款码", "QR code uploaded"),
  ].filter(Boolean).join(" · ");

  return (
    <section
      id="settlement-profile"
      className={onboarding ? `${styles.section} ${styles.onboardingSection}` : styles.section}
      aria-labelledby="settlement-heading"
    >
      {onboarding && (
        <div className={styles.stepperCard}>
          <ol className={styles.stepper} aria-label={t("开通步骤", "Onboarding steps")}>
            <li data-state="done">
              <span className={styles.stepMarker} role="img" aria-label={t("已完成", "Completed")}>
                <Icon name="check" size={14} />
              </span>
              <span>{t("登录账号", "Sign in")}</span>
            </li>
            <li data-state="active" aria-current="step">
              <span className={styles.stepMarker}>2</span>
              <span>{t("绑定收款方式", "Payout method")}</span>
            </li>
            <li data-state="pending">
              <span className={styles.stepMarker}>3</span>
              <span>{t("领号与对账", "Claim & bills")}</span>
            </li>
          </ol>
        </div>
      )}

      <ProfileForm
        key={`${memberId}:${onboarding}:${payoutMethods.alipayEnabled}:${payoutMethods.wechatEnabled}`}
        onboarding={onboarding}
        profile={profile}
        summary={summary}
        bound={Boolean(payoutMethod)}
        maxBytes={maxQrBytes}
        allowAlipay={payoutMethods.alipayEnabled}
        allowWechat={payoutMethods.wechatEnabled}
        saveAction={saveAction}
      />
    </section>
  );
}
