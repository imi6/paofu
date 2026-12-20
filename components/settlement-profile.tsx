import { getI18n } from "@/lib/i18n-server";
import { maxQrBytes, type SettlementInfo } from "@/lib/settlement-profile";
import { bindAddressAction, saveProfileAction } from "@/app/member-profile/actions";
import { ProfileForm } from "@/app/member-profile/profile-form";
import { Icon, InlineIcon } from "./portal-icons";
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

  return (
    <section id="settlement-profile" className={onboarding ? `${styles.card} ${styles.onboarding}` : styles.card} aria-labelledby="settlement-heading">
      {onboarding && (
        <ol className={styles.stepper} aria-label={t("开通步骤", "Onboarding steps")}>
          <li data-state="done"><span><InlineIcon name="check" /></span>{t("登录账号", "Sign in")}</li>
          <li data-state="active" aria-current="step"><span>2</span>{t("绑定收款地址", "Link address")}</li>
          <li data-state="pending"><span>3</span>{t("领号与对账", "Claim & bills")}</li>
        </ol>
      )}
      {onboarding ? (
        <h1 id="settlement-heading">{t("绑定收款地址", "Link a payout address")}</h1>
      ) : (
        <h2 id="settlement-heading">{t("收款信息", "Payout details")}</h2>
      )}
      <p id="address-requirement">
        {onboarding ? t(
          "完成领号与对账前，请至少绑定一个本人公开收款地址（支持 BSC 或 Tron，可同时填写）。",
          "Before claiming seats or viewing bills, link at least one personal public payout address (BSC or Tron, or both).",
        ) : t(
          "BSC 和 Tron 收款地址至少保留一个。清空最后一个地址将无法保存。",
          "Keep at least one BSC or Tron payout address. You can’t save if both are empty.",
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
        <Icon name="shield" size={14} />
        <span>
          {onboarding ? t(
            "仅填写本人的公开收款地址，切勿提交私钥或助记词。",
            "Use only your own public payout address. Never enter a private key or recovery phrase.",
          ) : t(
            "本站只保存资料，不会发起付款。只填写本人的公开收款信息，切勿提交私钥、助记词、密码、验证码或登录二维码。",
            "This site only stores your details and does not send payments. Use only your own public payout details. Never submit private keys, recovery phrases, passwords, verification codes, or sign-in QR codes.",
          )}
        </span>
      </p>
    </section>
  );
}
