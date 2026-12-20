import Link from "next/link";
import { InlineIcon } from "@/components/portal-icons";
import { redirect } from "next/navigation";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { PortalShell } from "@/components/portal-shell";
import { MemberLogin } from "@/components/member-login";
import { getMarket } from "@/lib/market";
import { getAssignments } from "@/lib/inventory";
import { currentMember, memberDestination } from "@/lib/members";
import { canClaim, stockLabel, beijing } from "@/lib/catalog";
import { displayContent } from "@/lib/i18n";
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
    ? await Promise.all([getSettlementProfile(user.id), getAssignments(user.id)])
    : [null, []];
  if (user && (!profile || !hasPayoutAddress(profile))) {
    const next = typeof query.station === "string" ? memberDestination(`/claim?station=${query.station}`) : "/claim";
    redirect(`/me?next=${encodeURIComponent(next)}`);
  }
  const target = stations.find(s => s.id === query.station);
  const ordered = target ? [target,...stations.filter(s => s !== target)] : stations;
  const own = new Map(assignments.map(a => [a.stationId, a]));
  const available = stations.filter(s => canClaim(s.stock) && !own.has(s.id)).length;
  return <PortalShell member={user}>
    <div className={css.heading}>
      <div><h1>{t("自助领号", "Claim a Seat")}</h1><p>{t("每人每台限领一个本站席位，领取后可在「我的账号」查看。", "You can claim one seat per platform. Find your seats in My Account.")}</p></div>
      <RefreshSeats/>
    </div>
    <div className={css.grid}>
      <section className={css.panel} aria-label={t("号台库存", "Platform availability")}>
        <h2>{t("可选号台", "Platforms")} <span>{t(`${available} 个可领`, `${available} available`)}</span></h2>
        {query.station && !target && <p role="status">{t("所选的号台已下架或不存在，请选择其他号台。", "The selected platform was removed or doesn't exist. Choose another platform.")}</p>}
        {!stations.length && <p>{t("暂无已发布的号台，请稍后再来。", "No platforms have been published yet. Check back later.")}</p>}
        {ordered.map(s => {
          const assigned = own.get(s.id);
          const link = `/claim?station=${encodeURIComponent(s.id)}`;
          const name = displayContent(s.name, locale);
          const updated = !assigned && s.stock.updatedAt ? beijing(s.stock.updatedAt, locale) : null;
          return <article className={css.row} key={s.id} data-current={s===target}>
            <div><h3><Link href={`/stations/${encodeURIComponent(s.id)}`}>{name} <InlineIcon name="upRight" /></Link>{s===target && <small>{t("当前选择", "Selected")}</small>}</h3>
              <p>{assigned ? `${t("已领取", "Claimed")} · ${beijing(assigned.claimedAt, locale)}` : stockLabel(s.stock, locale)}{updated && ` · ${t(`${updated} 更新`, `Updated ${updated}`)}`}</p>
              {s.stock.message && <p>{displayContent(s.stock.message, locale)}</p>}
            </div>
            {assigned ? <CopySeat code={assigned.code}/> : !canClaim(s.stock) ? <Link href={`/stations/${s.id}`} className="pf-textlink">{t("查看说明", "View details")}</Link>
              : user ? <ClaimButton key={user.id} id={s.id} name={name} memberId={user.id} memberName={user.name}/>
              : <Link className="pf-btn pf-secondary" href={`${link}#login`}>{t("登录后领取", "Sign in to claim")}</Link>}
          </article>;
        })}
      </section>
      <div id="login" className={css.side}>
        {user ? <section className={css.panel}>
          <h2>{user.name}</h2>
          <p>{t(`已领 ${own.size} 个席位。已领取的号台无需再次申请。`, `You've claimed ${own.size} ${own.size === 1 ? "seat" : "seats"}. You don't need to reapply for those platforms.`)}</p>
          <Link className="pf-textlink" href="/me">{t("查看我的账号", "View My Account")} <InlineIcon name="arrow" /></Link>
        </section> : <MemberLogin next={target ? `/claim?station=${target.id}` : "/claim"}/>}
        <section className={css.panel}>
          <h2>{t("领取前须知", "Before you claim")}</h2>
          <p>{t("本站分配的是用于用量核对的席位编号，不是第三方登录凭据。领号库存与收量状态分别维护，请先查看号台的模型与套餐要求。", "A seat ID is for checking usage, not for signing in to a third-party service. Seat availability and whether a platform accepts usage are tracked separately. Check the platform’s model and plan requirements first.")}</p>
          <Link className="pf-textlink" href="/platforms">{t("对比号台", "Compare platforms")} <InlineIcon name="arrow" /></Link>
        </section>
      </div>
    </div>
  </PortalShell>;
}
