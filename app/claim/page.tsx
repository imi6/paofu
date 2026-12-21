import Link from "next/link";
import { InlineIcon } from "@/components/portal-icons";
import { StationMark } from "@/components/station-mark";
import { redirect } from "next/navigation";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { PortalShell } from "@/components/portal-shell";
import { MemberLogin } from "@/components/member-login";
import { getMarket } from "@/lib/market";
import { getAssignments } from "@/lib/inventory";
import { currentMember, memberDestination } from "@/lib/members";
import { canClaim, stockLabel, beijing, price } from "@/lib/catalog";
import { displayContent, displayTier, displayUnit } from "@/lib/i18n";
import type { MarketStation } from "@/lib/portal-types";
import { formatStationPackage } from "@/lib/station-package";
import { getI18n } from "@/lib/i18n-server";
import { ClaimButton, CopySeat, RefreshSeats } from "./controls";
import css from "./seats.module.css";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { t } = await getI18n();
  return {title:t("自助领号 · 跑付平台", "Claim a Seat · Paofu Platform"), robots:{index:false,follow:false}};
}

export default async function ClaimPage({searchParams}: {searchParams: Promise<{station?:string}>}) {
  const [user, query, {locale, t}, {stations}] = await Promise.all([
    currentMember(), searchParams, getI18n(), getMarket(),
  ]);
  const [profile, assignments] = user
    ? await Promise.all([getSettlementProfile(user.id), getAssignments(user.id, true)])
    : [null, []];
  if (user && (!profile || !hasPayoutAddress(profile))) {
    const next = typeof query.station === "string" ? memberDestination(`/claim?station=${query.station}`) : "/claim";
    redirect(`/me?next=${encodeURIComponent(next)}`);
  }
  const target = stations.find(s => s.id === query.station);
  const apiHubHref = target ? `/unsettled?station=${encodeURIComponent(target.id)}#apihub` : "/unsettled#apihub";
  const ordered = target ? [target,...stations.filter(s => s !== target)] : stations;
  const own = new Map(assignments.map(a => [a.stationId, a]));
  const claimed = ordered.filter(s => own.has(s.id));
  const unclaimed = ordered.filter(s => !own.has(s.id));
  const available = unclaimed.filter(s => canClaim(s.stock));
  const unavailable = unclaimed.filter(s => !canClaim(s.stock));
  const emptyMessage = !stations.length
    ? t("暂无已发布的号台，请稍后再来。", "No platforms have been published yet. Check back later.")
    : !unclaimed.length
      ? t("你已全部领取，每个已发布的号台都有你的席位。", "You’ve claimed a seat on every published platform.")
      : t("未领取的号台暂时缺货或未开放新领号，请查看各号台的原因。", "The remaining platforms are out of stock or closed to new claims. See each platform for details.");

  function stationDetails(s: MarketStation) {
    return {
      websiteUrl: s.websiteUrl,
      plan: formatStationPackage(s, locale),
      quotes: s.quotes.map(q => [
        q.label ? displayTier(q.label, locale) : "",
        `¥${price(q.amount, locale)}/${displayUnit(q.unitText, locale)}`,
        q.note ? displayContent(q.note, locale) : "",
      ].filter(Boolean).join(" ")),
    };
  }

  function renderCard(s: MarketStation) {
    const assigned = own.get(s.id);
    const canTake = !assigned && canClaim(s.stock);
    const id = encodeURIComponent(s.id);
    const name = displayContent(s.name, locale);
    const updated = !assigned && s.stock.updatedAt ? beijing(s.stock.updatedAt, locale) : null;
    const models = s.models.map(m => displayContent(m.name, locale)).join(t("、", ", ")) || displayContent(s.modelDescription, locale);
    const subtitle = s.platformTags.join(" / ") || (s.quotes[0] ? displayUnit(s.quotes[0].unitText, locale) : "");
    const details = stationDetails(s);
    const badge = assigned ? t("已领取", "Claimed") : canTake ? t("可领取", "Available") : t("暂不可领取", "Unavailable");
    return <article id={s === target ? "claim-selected" : undefined} tabIndex={s === target ? -1 : undefined}
      className={css.card} key={s.id} data-current={s === target} data-state={assigned ? "claimed" : canTake ? "available" : "unavailable"}>
      <header className={css.cardHead}>
        <StationMark stationId={s.id} name={name} platform={s.platformTags[0]} iconUrl={s.iconUrl} size={40} className={css.cardMark}/>
        <div className={css.cardTitle}>
          <h3>
            <Link href={`/stations/${id}`}>{name}</Link>
            {s === target && <small>{t("当前选择", "Selected")}</small>}
          </h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <span className={css.cardBadge} data-tone={canTake ? "open" : "closed"}>{badge}</span>
      </header>
      {canTake && s.quotes.length > 0 && <ul className={css.cardRates} aria-label={t("当前报价", "Current rates")}>
        {s.quotes.map(q => <li key={q.id}>
          <span className={css.rateName}>{displayTier(q.label || "统一价", locale)}</span>
          <strong className={css.ratePrice}>¥{price(q.amount, locale)}<small>/{displayUnit(q.unitText, locale)}</small></strong>
          {q.note && <span className={css.rateNote}>{displayContent(q.note, locale)}</span>}
        </li>)}
      </ul>}
      <div className={css.cardBody}>
        {canTake && models && <p>{t("模型：", "Models: ")}{models}</p>}
        {canTake && (s.requirementText || s.accountTags.length > 0) && <p>{formatStationPackage(s, locale)}</p>}
        {s.stock.message && <p>{displayContent(s.stock.message, locale)}</p>}
        {updated && <p className={css.cardUpdated}>{t(`${updated} 更新`, `Updated ${updated}`)}</p>}
      </div>
      <div className={css.cardFoot}>
        <Link href={`/stations/${id}`} className={css.detailLink}>{t("平台详情", "Platform details")} <InlineIcon name="arrow"/></Link>
        <span className={css.stockCount}>
          {canTake ? t(`剩余可领取账号 ${s.stock.available} 个`, `${s.stock.available.toLocaleString(locale)} seats left`) : stockLabel(s.stock, locale)}
        </span>
      </div>
      <div className={css.cardAction}>
        {assigned ? <CopySeat code={assigned.code} credentials={assigned.credentials} details={details}/> : !canTake
          ? <Link href={`/stations/${id}`} className={css.cardButton}>{t("查看说明", "View details")}</Link>
          : user ? <ClaimButton key={user.id} id={s.id} name={name} memberId={user.id} memberName={user.name} details={details}/>
          : <Link className={css.cardButton} href={`/claim?station=${id}#login`}>{t("登录后领取", "Sign in to claim")}</Link>}
      </div>
    </article>;
  }

  function renderClaimed(s: MarketStation) {
    const assigned = own.get(s.id);
    if (!assigned) return null;
    const id = encodeURIComponent(s.id);
    const name = displayContent(s.name, locale);
    const details = stationDetails(s);
    return <article id={s === target ? "claim-selected" : undefined} tabIndex={s === target ? -1 : undefined}
      className={`${css.row} ${css.accountRow}`} key={s.id} data-current={s === target}>
      <div className={css.accountHeader}>
        <div className={css.accountIdentity}>
          <h3>
            <StationMark stationId={s.id} name={name} platform={s.platformTags[0]} iconUrl={s.iconUrl} size={28}/>
            <span>{name}</span>
          </h3>
          <p>{t(`${beijing(assigned.claimedAt, locale)} 领取 · 北京时间`, `Claimed ${beijing(assigned.claimedAt, locale)} · Beijing time`)}</p>
        </div>
        <Link href={`/stations/${id}`} className={css.detailLink}>{t("平台详情", "Platform details")} <InlineIcon name="arrow"/></Link>
      </div>
      <CopySeat code={assigned.code} credentials={assigned.credentials} details={details}/>
    </article>;
  }

  return <PortalShell member={user}>
    <div className={css.heading}>
      <div>
        <h1>{t("自助领号", "Claim a Seat")}</h1>
        <p>{t("每人每台限领一个本站席位，领取后可在「我的账号」查看。", "You can claim one seat per platform. Find your seats in My Account.")}</p>
        <nav className={css.jumps} aria-label={t("已有账号", "Existing accounts")}>
          <Link id="bind" className="pf-textlink" href={apiHubHref}>{t("APIHub 绑定与查询", "Link or check APIHub")} <InlineIcon name="arrow" /></Link>
          <Link id="liangxu" className="pf-textlink" href="/unsettled#bykey">{t("查询量序云未结算", "Check Liangxu unsettled USD")} <InlineIcon name="arrow" /></Link>
        </nav>
      </div>
      <RefreshSeats/>
    </div>
    <section className={css.availableSection} aria-label={t("号台库存", "Platform availability")}>
      {query.station && !target && <p id="claim-selected" tabIndex={-1} role="status">{t("所选的号台已下架或不存在，请选择其他号台。", "The selected platform was removed or doesn't exist. Choose another platform.")}</p>}
      {!available.length && <>
        <p role="status">{emptyMessage}</p>
        <div className={css.jumps}>
          {unavailable.length > 0 && <a className="pf-textlink" href="#claim-unavailable">{t("查看不可领原因", "See why platforms are unavailable")}</a>}
          {claimed.length > 0 && <a className="pf-textlink" href="#claim-codes">{t("查看已领编号", "View claimed seat IDs")}</a>}
          {own.size > claimed.length && <Link className="pf-textlink" href="/me">{t("查看全部席位", "View all my seats")}</Link>}
        </div>
      </>}
      {available.length > 0 && <div className={css.cards}>{available.map(renderCard)}</div>}
    </section>
    {unavailable.length > 0 && <details className={`${css.unavailablePanel} ${css.unavailable}`} open={!available.length || (!!target && unavailable.includes(target))}>
      <summary id="claim-unavailable">{t(`暂不可领取 · ${unavailable.length} 个平台`, `Temporarily unavailable · ${unavailable.length} ${unavailable.length === 1 ? "platform" : "platforms"}`)}</summary>
      <div className={css.cards}>{unavailable.map(renderCard)}</div>
    </details>}
    {claimed.length > 0 && <section id="claim-codes" tabIndex={-1} className={css.panel}>
      <h2>{t("已领取", "Already claimed")}</h2>
      {claimed.map(renderClaimed)}
    </section>}
    <div className={css.bottomGrid}>
      <div id="login">
        {user ? <section className={css.panel}>
          <h2>{user.name}</h2>
          <p>{t(`已领 ${own.size} 个席位。已有席位也可申请绑定旧账号。`, `You've claimed ${own.size} ${own.size === 1 ? "seat" : "seats"}. You can still link an existing account.`)}</p>
          <Link className="pf-textlink" href="/me">{t("查看我的账号", "View My Account")} <InlineIcon name="arrow" /></Link>
        </section> : <MemberLogin next={target ? `/claim?station=${target.id}` : "/claim"}/>}
      </div>
      <section className={css.panel}>
        <h2>{t("领取前须知", "Before you claim")}</h2>
        <p>{t("领取后会显示分配给你的子账号和密码，并自动关联到本站账号。领号库存与收量状态分别维护，请先查看号台的模型与套餐要求。", "After claiming, your assigned subaccount and password will be shown and linked to your site account. Seat availability and intake status are managed separately. Check the platform’s model and plan requirements first.")}</p>
        <Link className="pf-textlink" href="/platforms">{t("对比号台", "Compare platforms")} <InlineIcon name="arrow" /></Link>
      </section>
    </div>
    <p>{t("管理员释放席位后，可在这里重新领取；如需更换账号请联系管理员。", "Once an administrator releases your seat, you can claim one here again. To switch accounts, contact an administrator.")}</p>
  </PortalShell>;
}
