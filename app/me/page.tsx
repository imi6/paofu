import Link from "next/link";
import { InlineIcon } from "@/components/portal-icons";
import { redirect } from "next/navigation";
import { PortalShell } from "@/components/portal-shell";
import { StationMark } from "@/components/station-mark";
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
import { memberBindings } from "@/lib/station-bindings";
import type { BindingStatus, BindingView } from "@/lib/binding-types";
import { getMarket } from "@/lib/market";
import { currentMember, memberDestination } from "@/lib/members";
import { memberEmailViews } from "@/lib/member-email";
import { getRegistrationPolicy } from "@/lib/registration-settings";
import { displayContent } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getTelegramAccountConfig } from "@/lib/runtime-settings";
import { SeatList } from "./seat-list";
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
  const bindingLoginHint = t(
    "绑定审核通过后，本地会员可用 #账号标识 和本站密码登录；绑定申请中填写的 APIHub 密码仅用于管理员审核，与本登录密码无关。",
    "Once the link is approved, local members can sign in with #AccountID and their password for this site. The APIHub password entered for linking is used only for administrator review and is not your sign-in password.",
  );
  if (!member) {
    const [siteKey, bindingPolicy] = await Promise.all([turnstileSiteKey(), binding ? getRegistrationPolicy() : null, marketPromise]);
    return <PortalShell member={null}>
      <div className={css.heading}>
        <div>
          <h1>{t("我的账号", "My Account")}</h1>
          <p>{t("登录后查看已领取的号台、维护收款信息并核对账单。", "Sign in to see your seats, manage payout details and review your bills.")}</p>
          {!binding && <p>{bindingLoginHint}</p>}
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
  const [profile, seats, mfa, telegramStatus, emails, market] = await Promise.all([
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
  const currentStations = new Set(market.stations.filter(s => s.collectionStatus !== "paused").map(s => s.id));
  const bindings: BindingView[] = profile ? await memberBindings(member.id) : [];
  const bindingStatus: Record<BindingStatus, string> = {
    pending: t("待审核", "Pending review"),
    approved: t("已通过", "Approved"),
    rejected: t("已拒绝", "Rejected"),
  };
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
          <SeatList key={member.id} seats={seats.map(({id, stationId, stationName, claimedAt, code}) => ({
            id, stationId, stationName, claimedAt, code, historical: !currentStations.has(stationId),
          }))}/>
          <div className={css.buttons}>
            <Link className="pf-btn" href="/claim">{t("自助领号", "Claim a Seat")}</Link>
            <Link className="pf-btn pf-secondary" href="/claim#bind">{t("已有账号，前往绑定", "Already have an account? Link it")}</Link>
            <Link className="pf-btn pf-secondary" href="/bills">{t("查看账单", "View Bills")}</Link>
          </div>
        </section>
        {bindings.length > 0 && <section className={css.panel}>
          <h2>{t("号台账号绑定", "Linked platform accounts")}</h2>
          {bindings.map(item => (
            <article key={item.id} className={css.row}>
              <div>
                <h3 style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <StationMark stationId={item.stationId} name={item.stationName} size={22} />
                  <span>{displayContent(item.stationName, locale)}</span>
                </h3>
                <p>{item.masked}</p>
              </div>
              <small>{bindingStatus[item.status]}</small>
            </article>
          ))}
          <p>{bindingLoginHint}</p>
          <div className={css.buttons}>
            <Link className="pf-textlink" href="/claim#bind">{t("管理绑定", "Manage linked accounts")} <InlineIcon name="arrow" /></Link>
          </div>
        </section>}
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
