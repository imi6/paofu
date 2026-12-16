import { unstable_noStore as noStore } from "next/cache";
import { getI18n } from "@/lib/i18n-server";
import { currentMember } from "@/lib/members";
import { getSettlementProfile, maxQrBytes } from "@/lib/settlement-profile";
import { saveProfileAction } from "@/app/member-profile/actions";
import { ProfileForm } from "@/app/member-profile/profile-form";
import styles from "./settlement-profile.module.css";

export async function SettlementProfile() {
  noStore();
  const member = await currentMember();
  if (!member) return null;
  const [{ t }, profile] = await Promise.all([getI18n(), getSettlementProfile(member.id)]);
  return (
    <section id="settlement-profile" className={styles.card} aria-labelledby="settlement-heading">
      <h2 id="settlement-heading">{t("收款信息", "Payout details")} <span>{t("选填", "Optional")}</span></h2>
      <p>{t(
        "只填写自己的公开收款信息。清空文字或勾选删除后保存，即可移除对应信息。",
        "Enter only your own public payout details. To remove an item, clear the field or check its removal box, then save.",
      )}</p>
      <p>{t(
        "本站只保存资料，不会发起付款。请勿提交私钥、助记词、密码、验证码或登录二维码。",
        "This site only stores your details. It does not send payments. Never submit private keys, recovery phrases, passwords, verification codes, or sign-in QR codes.",
      )}</p>
      <ProfileForm
        key={member.id}
        profile={profile}
        maxBytes={maxQrBytes}
        saveAction={saveProfileAction.bind(null, member.id)}
      />
    </section>
  );
}
