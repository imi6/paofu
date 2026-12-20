import Link from "next/link";
import { InlineIcon } from "@/components/portal-icons";
import { redirect } from "next/navigation";
import { PortalShell } from "@/components/portal-shell";
import { MemberLogin, MemberLogout } from "@/components/member-login";
import { LoginForm } from "../member-auth/login-form";
import { mfaAction } from "./mfa-actions";
import { MfaPanel } from "./mfa-panel";
import { telegramAction } from "./telegram-actions";
import { TelegramPanel } from "./telegram-panel";
import styles from "./telegram.module.css";
import { SettlementProfile } from "@/components/settlement-profile";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { getAssignments } from "@/lib/inventory";
import { getMarket } from "@/lib/market";
import { currentMember, memberDestination } from "@/lib/members";
import { memberEmailViews } from "@/lib/member-email";
import { getRegistrationPolicy } from "@/lib/registration-settings";
import { beijing } from "@/lib/catalog";
import { displayContent } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getTelegramAccountConfig } from "@/lib/runtime-settings";
import { CopySeat } from "../claim/controls";
import css from "../claim/seats.module.css";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { t } = await getI18n();
  return {title:t("我的账号 · 跑付平台", "My Account · Paofu Platform"), robots:{index:false,follow:false}};
}

const bindDestination = "/me?bind=1#telegram";

export default async function MemberPage({searchParams}: {searchParams: Promise<{next?:string; bind?:string; register?:string}>}) {
  const marketPromise = getMarket();
  const [member, query, {locale, t}, telegram] = await Promise.all([
    currentMember(), searchParams, getI18n(), getTelegramAccountConfig(),
  ]);
  const next = memberDestination(typeof query.next === "string" ? query.next : "/me");
  // LoginForm uses location.replace(next). A fragment-only navigation would not reload the session.
  if (!member && query.bind === "1") redirect(`/me?next=${encodeURIComponent(bindDestination)}#telegram`);
  const binding = next === bindDestination;
  if (!member) {
    const [siteKey, bindingPolicy] = await Promise.all([turnstileSiteKey(), binding ? getRegistrationPolicy() : null, marketPromise]);
    return <PortalShell member={null}>
      <div className={css.heading}>
        <div>
          <h1>{t("我的账号", "My Account")}</h1>
          <p>{t("登录后查看已领取的号台、维护收款信息并核对账单。", "Sign in to see your seats, manage payout details and review your bills.")}</p>
        </div>
      </div>
      <div className={css.login}>
        {binding ? <section id="telegram" className={`${css.panel} ${styles.panel}`}>
          <h2>{t("绑定 Telegram", "Link Telegram")}</h2>
          <p>{t("请先用已有的本站会员账号登录，再回到这里绑定 Telegram。请勿向机器人发送密码或登录码。", "Sign in with your existing site account first. You'll return here to link Telegram. Never send passwords or sign-in codes to the bot.")}</p>
          {!telegram && <p>{t("本站尚未启用 Telegram 绑定。", "Telegram linking is not enabled on this site.")}</p>}
          {bindingPolicy?.localEnabled ? <LoginForm local next={bindDestination} siteKey={siteKey}/> :
            <p>{t("本站会员登录暂未开放，请联系管理员。", "Local sign-in is unavailable. Please contact the site administrator.")}</p>}
        </section> : <MemberLogin next={next} initialRegister={query.register === "1"}/>}
      </div>
    </PortalShell>;
  }
  const [profile, seats, mfa, telegramStatus, emails] = await Promise.all([
    getSettlementProfile(member.id),
    getAssignments(member.id),
    mfaAction(member.id, { action: "status" }),
    telegramAction(member.id, { action: "status" }),
    memberEmailViews([member.id]),
    marketPromise,
  ]);
  const email = emails.get(member.id);
  const emailStatus = email && ` · ${email.masked} (${email.verified ? t("已验证", "Verified") : t("未验证", "Unverified")})`;
  if (profile && !hasPayoutAddress(profile)) {
    return <PortalShell member={member}>
      <div className={css.heading}>
        <p>{t("当前会员", "Signed in as")} · {member.name}{emailStatus}</p>
        <MemberLogout/>
      </div>
      <SettlementProfile memberId={member.id} profile={profile} onboarding next={query.bind === "1" ? bindDestination : next}/>
    </PortalShell>;
  }
  return <PortalShell member={member}>
    <div className={css.heading}>
      <div>
        <h1>{t("我的账号", "My Account")}</h1>
        <p>{`${member.name} · ${member.telegramId ? t("Telegram 会员", "Telegram member") : t("本站会员", "Site member")}`}{emailStatus}</p>
      </div>
      <MemberLogout/>
    </div>
    <div className={css.grid}>
      <div className={css.side}>
        <section className={css.panel}>
          <h2>{t("已领号台", "My Platforms")} <span>{t(`${seats.length} 个席位`, `${seats.length} ${seats.length === 1 ? "seat" : "seats"}`)}</span></h2>
          {seats.length === 0 && <p>{t("还没有领取席位。先从大厅确认套餐要求，再前往自助领号。", "You haven't claimed a seat yet. Check the plan requirements under Platforms, then go to Claim a Seat.")}</p>}
          {seats.map(a => {
            const claimedAt = beijing(a.claimedAt, locale);
            return <article key={a.id} className={css.row}>
              <div><h3>{displayContent(a.stationName, locale)}</h3><p>{t(`${claimedAt} 领取 · 北京时间`, `Claimed ${claimedAt} · Beijing time`)}</p></div>
              <CopySeat code={a.code}/>
            </article>;
          })}
          <div className={css.buttons}><Link className="pf-btn" href="/claim">{t("自助领号", "Claim a Seat")}</Link><Link className="pf-btn pf-secondary" href="/bills">{t("查看账单", "View Bills")}</Link></div>
        </section>
        {profile && <SettlementProfile memberId={member.id} profile={profile} onboarding={false} next={next}/>}
      </div>
      <div className={css.side}>
        <TelegramPanel key={member.id} memberId={member.id} initial={telegramStatus}/>
        {mfa && <MfaPanel key={mfa.kind === "ready" ? mfa.ref : mfa.kind} memberId={member.id} initial={mfa}/>}
        <section className={css.panel}>
          <h2>{t("常用入口", "Quick links")}</h2>
          <p>{t("关注列表保存在当前浏览器，换设备后不会同步。", "Your watchlist is saved in this browser and won't sync across devices.")}</p>
          <div className={css.buttons}>
            <Link href="/updates?followed=1" className="pf-textlink">{t("关注动态", "Updates from platforms you follow")} <InlineIcon name="arrow" /></Link>
            <Link href="/platforms" className="pf-textlink">{t("号台大厅", "Browse platforms")} <InlineIcon name="arrow" /></Link>
          </div>
        </section>
      </div>
    </div>
  </PortalShell>;
}
