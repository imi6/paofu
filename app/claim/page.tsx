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
import { memberBindings } from "@/lib/station-bindings";
import { accountPage } from "@/lib/binding-types";
import { BindingForm } from "./binding-form";
import { BykeyQueryForm } from "./bykey-query-form";
import binding from "./binding.module.css";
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
    ? await Promise.all([getSettlementProfile(user.id), getAssignments(user.id)])
    : [null, []];
  if (user && (!profile || !hasPayoutAddress(profile))) {
    const next = typeof query.station === "string" ? memberDestination(`/claim?station=${query.station}`) : "/claim";
    redirect(`/me?next=${encodeURIComponent(next)}`);
  }
  const requests = user ? await memberBindings(user.id).catch(() => null) : null;
  const target = stations.find(s => s.id === query.station);
  const ordered = target ? [target,...stations.filter(s => s !== target)] : stations;
  const own = new Map(assignments.map(a => [a.stationId, a]));
  const claimed = ordered.filter(s => own.has(s.id));
  const unclaimed = ordered.filter(s => !own.has(s.id));
  const available = unclaimed.filter(s => canClaim(s.stock));
  const unavailable = unclaimed.filter(s => !canClaim(s.stock));

  function renderStation(s: MarketStation) {
    const assigned = own.get(s.id);
    const canTake = !assigned && canClaim(s.stock);
    const id = encodeURIComponent(s.id);
    const name = displayContent(s.name, locale);
    const updated = !assigned && s.stock.updatedAt ? beijing(s.stock.updatedAt, locale) : null;
    const models = s.models.map(m => displayContent(m.name, locale)).join(t("、", ", ")) || displayContent(s.modelDescription, locale);
    return <article className={css.row} key={s.id} data-current={s === target}>
      <div className={css.stationInfo}>
        <h3>
          <Link href={`/stations/${id}`}>
            <StationMark stationId={s.id} name={name} platform={s.platformTags[0]} iconUrl={s.iconUrl} size={24}/>
            {name} <InlineIcon name="upRight" />
          </Link>
          {s === target && <small>{t("当前选择", "Selected")}</small>}
        </h3>
        <p>{assigned ? `${t("已领取", "Claimed")} · ${beijing(assigned.claimedAt, locale)}` : stockLabel(s.stock, locale)}{updated && ` · ${t(`${updated} 更新`, `Updated ${updated}`)}`}</p>
        {s.stock.message && <p>{displayContent(s.stock.message, locale)}</p>}
        {canTake && <>
          {models && <p>{t("模型：", "Models: ")}{models}</p>}
          {(s.requirementText || s.accountTags.length > 0) && <p>{t("套餐：", "Plan: ")}{formatStationPackage(s, locale)}</p>}
          {s.quotes.length > 0 && <ul className={css.quotes} aria-label={t("当前报价", "Current rates")}>
            {s.quotes.map(q => <li key={q.id}>
              {displayTier(q.label, locale)} <strong>¥{price(q.amount, locale)}/{displayUnit(q.unitText, locale)}</strong>
              {q.note && ` · ${displayContent(q.note, locale)}`}
            </li>)}
          </ul>}
        </>}
      </div>
      {assigned ? <CopySeat code={assigned.code}/> : !canTake ? <Link href={`/stations/${id}`} className="pf-textlink">{t("查看说明", "View details")}</Link>
        : user ? <ClaimButton key={user.id} id={s.id} name={name} memberId={user.id} memberName={user.name}/>
        : <Link className="pf-btn pf-secondary" href={`/claim?station=${id}#login`}>{t("登录后领取", "Sign in to claim")}</Link>}
    </article>;
  }

  return <PortalShell member={user}>
    <div className={css.heading}>
      <div>
        <h1>{t("自助领号", "Claim a Seat")}</h1>
        <p>{t("每人每台限领一个本站席位，领取后可在「我的账号」查看。", "You can claim one seat per platform. Find your seats in My Account.")}</p>
        <a className="pf-textlink" href="#bind">{t("已有账号，前往绑定", "Already have an account? Link it")} <InlineIcon name="arrow" /></a>
      </div>
      <RefreshSeats/>
    </div>
    <div className={css.grid}>
      <div className={css.side}>
        <section className={css.panel} aria-label={t("号台库存", "Platform availability")}>
          <h2>{t("可领取", "Available platforms")} <span>{t(`${available.length} 个可领`, `${available.length} available`)}</span></h2>
          {query.station && !target && <p role="status">{t("所选的号台已下架或不存在，请选择其他号台。", "The selected platform was removed or doesn't exist. Choose another platform.")}</p>}
          {!stations.length ? <p>{t("暂无已发布的号台，请稍后再来。", "No platforms have been published yet. Check back later.")}</p>
            : !available.length && <p>{t("暂无可领取的席位。", "No seats are available to claim right now.")}</p>}
          {available.map(renderStation)}
        </section>
        {claimed.length > 0 && <section className={css.panel}>
          <h2>{t("已领取", "Already claimed")}</h2>
          {claimed.map(renderStation)}
        </section>}
      </div>
      <div id="login" className={css.side}>
        {user ? <section className={css.panel}>
          <h2>{user.name}</h2>
          <p>{t(`已领 ${own.size} 个席位。已有席位也可申请绑定旧账号。`, `You've claimed ${own.size} ${own.size === 1 ? "seat" : "seats"}. You can still link an existing account.`)}</p>
          <Link className="pf-textlink" href="/me">{t("查看我的账号", "View My Account")} <InlineIcon name="arrow" /></Link>
        </section> : <MemberLogin next={target ? `/claim?station=${target.id}` : "/claim"}/>}
        <section className={css.panel}>
          <h2>{t("领取前须知", "Before you claim")}</h2>
          <p>{t("本站分配的是用于用量核对的席位编号，不是第三方登录凭据。领号库存与收量状态分别维护，请先查看号台的模型与套餐要求。", "A seat ID is for checking usage, not for signing in to a third-party service. Seat availability and whether a platform accepts usage are tracked separately. Check the platform’s model and plan requirements first.")}</p>
          <Link className="pf-textlink" href="/platforms">{t("对比号台", "Compare platforms")} <InlineIcon name="arrow" /></Link>
        </section>
      </div>
    </div>
    <section id="bind" className={`${css.panel} ${binding.section}`} aria-labelledby="bind-title" tabIndex={-1}>
      <h2 id="bind-title">{t("绑定已有 APIHub 账号", "Link an existing APIHub account")}</h2>
      <p>{t("即使已有本站席位或号台暂无库存，也可申请绑定。请填写 APIHub 账号和密码，申请由管理员人工核实，不占用领号库存。", "You can apply even if you already have a seat or the platform is out of stock. Enter your APIHub account and password; an administrator reviews each request manually. Linking uses no seats.")}</p>
      <a href={accountPage} target="_blank" rel="noopener noreferrer" className="pf-textlink">
        {t("另页打开 APIHub", "Open APIHub in a new tab")} <InlineIcon name="upRight" />
      </a>
      {user ? <BindingForm
        key={user.id}
        memberId={user.id}
        english={locale.startsWith("en")}
        stations={ordered.map(s => ({id: s.id, name: displayContent(s.name, locale)}))}
        selected={target?.id}
        requests={requests?.map(({id, stationId, stationName, masked, status}) => ({id, stationId, stationName, masked, status})) ?? null}
      /> : <p>
        {t("申请绑定 APIHub 账号前，请先登录本站，在个人中心绑定冷钱包、币安 ID 或欧易 ID。", "Before linking an APIHub account, sign in and add a cold wallet, Binance ID or OKX ID in My Account.")} {" "}
        <a href="#login" className="pf-textlink">{t("登录本站", "Sign in here")} <InlineIcon name="arrow" /></a>
      </p>}
    </section>
    <section id="liangxu" className={`${css.panel} ${binding.section}`} aria-labelledby="liangxu-title" tabIndex={-1}>
      <h2 id="liangxu-title">{t("查询量序云未结算", "Check Liangxu unsettled USD")}</h2>
      <p>{t("登录后填写量序账号密码，通过 Cloudflare 过盾后读取量序「我的账单」，直接显示该账号当前未结算刀数。", "After signing in, enter your Liangxu username and password to pass the Cloudflare challenge, read “My bills” and see the account’s current unsettled knife USD.")}</p>
      {user ? <BykeyQueryForm key={user.id} memberId={user.id} english={locale.startsWith("en")} /> : <p>
        {t("查询量序云未结算前，请先登录本站。", "Sign in to this site before checking Liangxu unsettled USD.")} {" "}
        <a href="#login" className="pf-textlink">{t("登录本站", "Sign in here")} <InlineIcon name="arrow" /></a>
      </p>}
    </section>
    {unavailable.length > 0 && <details className={`${css.panel} ${css.unavailable}`} open={!!target && unavailable.includes(target)}>
      <summary>{t(`暂不可领取 · ${unavailable.length} 个号台`, `Temporarily unavailable · ${unavailable.length} ${unavailable.length === 1 ? "platform" : "platforms"}`)}</summary>
      {unavailable.map(renderStation)}
    </details>}
    <p>{t("管理员释放席位后，可在这里重新领取；如需更换账号请联系管理员。", "Once an administrator releases your seat, you can claim one here again. To switch accounts, contact an administrator.")}</p>
  </PortalShell>;
}
