import Link from "next/link";
import { Icon, InlineIcon } from "@/components/portal-icons";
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
import { bindingProviderLabel, bindingProviderOf, bindingReasonText, type BindingStatus, type BindingView } from "@/lib/binding-types";
import { getMarket } from "@/lib/market";
import { currentMember, memberDestination } from "@/lib/members";
import { memberEmailViews } from "@/lib/member-email";
import { getRegistrationPolicy } from "@/lib/registration-settings";
import { displayContent, displayTier, displayUnit } from "@/lib/i18n";
import { price } from "@/lib/catalog";
import { formatStationPackage } from "@/lib/station-package";
import { getI18n } from "@/lib/i18n-server";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getTelegramAccountConfig } from "@/lib/runtime-settings";
import { AccountOverview } from "./account-overview";
import { AccountTodos } from "./account-todos";
import { AccountPrivacy } from "./account-privacy";
import { AccountTabs, type AccountTabId } from "./account-tabs";
import account from "./account.module.css";
import { SeatList } from "./seat-list";
import css from "../claim/seats.module.css";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { t } = await getI18n();
  return {title:t("我的账号 · 跑付平台", "My Account · Paofu Platform"), robots:{index:false,follow:false}};
}

const bindDestination = "/me?bind=1#telegram";

export default async function MemberPage({searchParams}: {searchParams: Promise<{next?:string; bind?:string; register?:string; tab?:string}>}) {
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
          {!binding && <p>{t("绑定通过后，本站会员可用 #账号标识 和本站密码登录。", "After approval, site members can sign in with #AccountID and their site password.")}</p>}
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
    getAssignments(member.id, true),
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
  const stationById = new Map(market.stations.map(station => [station.id, station]));
  const seatRows = seats.map(({id, stationId, stationName, claimedAt, code, credentials}) => ({
    id, stationId, stationName, claimedAt, code,
    credentials,
    details: stationById.has(stationId) ? (() => {
      const station = stationById.get(stationId)!;
      return {
        websiteUrl: station.websiteUrl,
        billsHref: `/bills?station=${encodeURIComponent(stationId)}`,
        note: displayContent(station.publicNote, locale),
        plan: formatStationPackage(station, locale),
        quotes: station.quotes.map(quote => [
          quote.label ? displayTier(quote.label, locale) : "",
          `¥${price(quote.amount, locale)}/${displayUnit(quote.unitText, locale)}`,
          quote.note ? displayContent(quote.note, locale) : "",
        ].filter(Boolean).join(" ")),
      };
    })() : undefined,
    historical: !currentStations.has(stationId),
  }));
  const historicalCount = seatRows.filter(seat => seat.historical).length;
  const currentCount = seatRows.length - historicalCount;
  const bindings: BindingView[] = profile ? await memberBindings(member.id) : [];
  const activeStations = new Set(bindings.filter(item => item.status !== "rejected").map(item => item.stationId));
  const bindingStatus: Record<BindingStatus, string> = {
    pending: t("待审核", "Pending review"),
    approved: t("已通过", "Approved"),
    rejected: t("已拒绝", "Rejected"),
  };
  const initialTab: AccountTabId = query.tab === "overview" || query.tab === "account" || query.tab === "payout"
    ? query.tab
    : query.bind === "1" ? "account" : "seats";
  return <PortalShell member={member}>
    <div className={css.heading}>
      <div className={account.identity}>
        <h1>{t("我的账号", "My Account")}</h1>
        <p>{`${member.name} · ${member.telegramId ? t("Telegram 会员", "Telegram member") : t("本站会员", "Site member")}`}{emailStatus}</p>
      </div>
      <MemberLogout/>
    </div>
    <div className={css.side}>
      <AccountTabs initialTab={initialTab} ariaLabel={t("我的账号栏目", "My Account sections")}
        extraLink={<Link className="pf-btn pf-secondary" href="/bills"><Icon name="bill"/>{t("我的账单", "My Bills")}</Link>}
        tabs={[
          { id: "overview", label: t("总览", "Overview"), content: <div className={account.tabContent}>
            <AccountOverview memberId={member.id} english={locale === "en"}/>
            <AccountTodos bindings={bindings} english={locale === "en"}/>
          </div> },
          { id: "seats", label: t("号台与绑定账号", "Seats and linked accounts"), content: <div className={account.tabContent}>
            <div className={account.tabActions}>
              <Link className="pf-btn" href="/claim"><Icon name="ticket"/>{t("自助领号", "Claim a Seat")}</Link>
            </div>
            <div className={account.panelGrid}>
              <section className={`${css.panel} ${account.seats}`}>
                <h2 className={account.counts}>
                  {t("已领席位", "My Seats")}
                  <span>{t(`当前 ${currentCount}`, `Current ${currentCount}`)}</span>
                  <span>{t(`历史 ${historicalCount}`, `Past ${historicalCount}`)}</span>
                </h2>
                <SeatList key={member.id} seats={seatRows}/>
              </section>
              <section id="accounts" className={`${css.side} ${account.bindingSection}`} aria-labelledby="accounts-title">
                <div className={`${css.panel} ${account.bindings}`}>
                  <div className={account.title}>
                    <h2 id="accounts-title">{t("账号管理", "Manage Accounts")}</h2>
                    <Link className="pf-textlink" href="/unsettled#apihub">
                      {t("管理绑定", "Manage links")} <InlineIcon name="arrow"/>
                    </Link>
                  </div>
                  {!bindings.length && <p>{t("暂无账号绑定记录。", "No accounts linked yet.")}</p>}
                  {bindings.map(item => (
                    <article key={item.id} className={css.row}>
                      <div className={account.station}>
                        <h3>
                          <StationMark stationId={item.stationId} name={item.stationName} size={22}/>
                          <span>{displayContent(item.stationName, locale)}</span>
                        </h3>
                        <p>{t("绑定账号：", "Linked username: ")}<bdi>{item.accountId}</bdi>{bindingProviderOf(item) === "119" && <span> · {bindingProviderLabel("119", locale === "en")}</span>}</p>
                      </div>
                      <small data-status={item.status}>{bindingStatus[item.status]}</small>
                      {item.status === "rejected" && <div className={account.rejection}>
                        <p>{t("拒绝原因：", "Reason: ")}{bindingReasonText(item.rejectionReason, locale === "en")}</p>
                        {!activeStations.has(item.stationId) && <Link className="pf-textlink" href={`/unsettled?station=${encodeURIComponent(item.stationId)}#${bindingProviderOf(item)}`}>
                          {t("重新申请", "Reapply")} <InlineIcon name="arrow"/>
                        </Link>}
                      </div>}
                    </article>
                  ))}
                </div>
              </section>
            </div>
          </div> },
          { id: "account", label: t("账号设置", "Account settings"), content: <div className={account.panelGrid}>
            <AccountPrivacy memberId={member.id} english={locale === "en"}/>
            {mfa && <MfaPanel key={mfa.kind === "ready" ? mfa.ref : mfa.kind} memberId={member.id} initial={mfa}/>}
            <TelegramPanel key={member.id} memberId={member.id} initial={telegramStatus}/>
          </div> },
          { id: "payout", label: t("收款设置", "Payout settings"), content:
            <SettlementProfile memberId={member.id} profile={profile} onboarding={false} next={next}/> },
        ]}
      />
    </div>
  </PortalShell>;
}
