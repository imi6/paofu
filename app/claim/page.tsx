import Link from "next/link";
import { Icon, InlineIcon } from "@/components/portal-icons";
import { StationMark } from "@/components/station-mark";
import { redirect } from "next/navigation";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { PortalShell } from "@/components/portal-shell";
import { getMarket } from "@/lib/market";
import { getAssignments } from "@/lib/inventory";
import { currentMember, memberDestination } from "@/lib/members";
import { canClaim, beijing, price, serviceLabel, settlementCycleLabel } from "@/lib/catalog";
import { displayContent, displayTier, displayUnit } from "@/lib/i18n";
import type { MarketStation } from "@/lib/portal-types";
import { formatStationPackage } from "@/lib/station-package";
import { stationBindingProvider } from "@/lib/station-provider";
import { getI18n } from "@/lib/i18n-server";
import { ClaimButton, RefreshSeats } from "./controls";
import css from "./seats.module.css";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("自助领号 · 跑付平台", "Claim a Seat · Paofu Platform"), robots: { index: false, follow: false } };
}

export default async function ClaimPage({ searchParams }: { searchParams: Promise<{ station?: string }> }) {
  const [user, query, { locale, t }, { stations }] = await Promise.all([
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
  const returnPath = target ? `/claim?station=${encodeURIComponent(target.id)}` : "/claim";
  const signInHref = (next: string) => `/me?next=${encodeURIComponent(next)}`;
  const ordered = target ? [target, ...stations.filter(s => s !== target)] : stations;
  const own = new Map(assignments.map(a => [a.stationId, a]));
  const unclaimed = ordered.filter(s => !own.has(s.id));
  const available = unclaimed.filter(s => canClaim(s.stock));
  const totalSeats = available.reduce((sum, s) => sum + s.stock.available, 0);

  const emptyMessage = !stations.length
    ? t("暂无已发布的号台，请稍后再来。", "No platforms have been published yet. Check back later.")
    : !available.length
      ? own.size > 0
        ? t("当前开放的号台你均已领取，或其余号台正在补号轮候中。", "You have claimed all open platforms, or remaining platforms are restocking.")
        : t("当前号池正在实时轮候补号，开放后可在此一键领取。", "Seat pools are currently in live queue. Refresh or check back shortly.")
      : "";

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
    const id = encodeURIComponent(s.id);
    const name = displayContent(s.name, locale);
    const provider = stationBindingProvider(s);
    const bindingHref = `/unsettled?station=${id}${provider ? `&tab=${provider}#${provider}` : ""}`;
    const updated = s.stock.updatedAt ? beijing(s.stock.updatedAt, locale) : null;
    const serviceChip = s.serviceTypes.length > 0
      ? s.serviceTypes.map(type => serviceLabel(type, locale)).join(" / ")
      : s.platformTags[0] || "";
    const modelTags = s.modelTags.length > 0
      ? s.modelTags.map(tag => displayContent(tag, locale))
      : s.models.map(m => displayContent(m.name, locale));
    const accountTags = s.accountTags.map(tag => displayContent(tag, locale));
    const reqText = displayContent(s.requirementText, locale).trim();
    const details = stationDetails(s);

    return (
      <article
        id={s === target ? "claim-selected" : undefined}
        tabIndex={s === target ? -1 : undefined}
        className={css.card}
        key={s.id}
        data-current={s === target}
      >
        <header className={css.cardHead}>
          <StationMark stationId={s.id} name={name} platform={s.platformTags[0]} iconUrl={s.iconUrl} size={42} className={css.cardMark} />
          <div className={css.cardTitle}>
            <h3>
              <Link href={`/stations/${id}`}>{name}</Link>
              {s === target && <small>{t("当前选择", "Selected")}</small>}
            </h3>
            <p>
              {[
                ...s.platformTags,
                s.settlementCycle ? settlementCycleLabel(s.settlementCycle, locale) : s.instantSettlement ? t("实时结算", "Instant settle") : t("稳定核算", "Verified billing"),
              ].filter(Boolean).join(" · ")}
            </p>
          </div>
          <span className={css.cardBadge}>
            <span className={css.cardBadgeDot} aria-hidden="true" />
            {t(`可领 ${s.stock.available} 席`, `${s.stock.available} left`)}
          </span>
        </header>

        {s.quotes.length > 0 && (
          <ul className={css.cardRates} aria-label={t("当前报价", "Current rates")}>
            {s.quotes.map(q => (
              <li key={q.id}>
                <span className={css.rateName}>{displayTier(q.label || "统一价", locale)}</span>
                <strong className={css.ratePrice}>
                  ¥{price(q.amount, locale)}<small> / {displayUnit(q.unitText, locale)}</small>
                </strong>
                {q.note && <span className={css.rateNote}>{displayContent(q.note, locale)}</span>}
              </li>
            ))}
          </ul>
        )}

        <div className={css.cardTags}>
          {serviceChip && <span className={css.tagIndigo}>{serviceChip}</span>}
          {modelTags.map(tag => (
            <span key={tag} className={css.tagNeutral}>{tag}</span>
          ))}
          {accountTags.map(tag => (
            <span key={tag} className={css.tagEmerald}>{tag}</span>
          ))}
          {s.settlementCycle ? <span className={css.tagEmerald}>{settlementCycleLabel(s.settlementCycle, locale)}</span> : s.instantSettlement && <span className={css.tagEmerald}>{t("随时结算", "Instant")}</span>}
        </div>

        {(reqText || s.publicNote || s.stock.message) && (
          <div className={css.cardBody}>
            {reqText && <p>{reqText}</p>}
            {s.publicNote && <p>{t("备注：", "Note: ")}{displayContent(s.publicNote, locale)}</p>}
            {s.stock.message && <p>{displayContent(s.stock.message, locale)}</p>}
          </div>
        )}

        <div className={css.cardFoot}>
          <Link href={`/stations/${id}`} className={css.detailLink}>
            {t("查看号台详情与走势", "Details & trend")} <InlineIcon name="arrow" />
          </Link>
          {updated && <span className={css.stockCount}>{t(`${updated} 更新`, `Updated ${updated}`)}</span>}
        </div>

        <div className={css.cardAction}>
          {user ? (
            <ClaimButton key={user.id} id={s.id} name={name} memberId={user.id} memberName={user.name} details={details} provider={provider} />
          ) : (
            <Link className="pf-btn" href={signInHref(`/claim?station=${id}`)}>
              <Icon name="ticket" size={15} />
              <span>{t("登录后领取", "Sign in to claim")}</span>
            </Link>
          )}
          <Link className="pf-btn pf-secondary" href={bindingHref}>
            <span>{t("已有账号绑定", "Link existing")}</span>
          </Link>
        </div>
      </article>
    );
  }

  const guideSteps = [
    [
      "01",
      t("配置收款资料", "Set up payout method"),
      t("首次领号前在「我的账号」绑定冷钱包、币安 UID 或欧易账号，用于自动出账与提现结算。", "Add a cold wallet, Binance UID, or OKX ID in My Account before your first seat claim."),
    ],
    [
      "02",
      t("一键分配专属子号", "Claim dedicated subaccount"),
      t("每人每台限领 1 个席位，确认领取后系统即刻下发专属账号与密码，并自动关联至本站账户。", "One seat per platform. Your assigned credentials are encrypted and linked immediately."),
    ],
    [
      "03",
      t("接入跑量与透明核账", "Run volume & track bills"),
      t("领号库存与收量状态独立维护，开跑前请核对号台支持模型与套餐要求，账单在「我的账单」实时同步。", "Check each platform's supported models and intake status before running. Track payouts in My Bills."),
    ],
  ] as const;

  return (
    <PortalShell member={user}>
      {/* Open-Canvas Hero Header matching Homepage */}
      <header className={css.heroHeader}>
        <div className={css.heroLead}>
          <span className={css.heroPill}>
            <span className={css.heroDot} aria-hidden="true" />
            <span>{t("SELF-SERVE CLAIM · 自助领号中枢", "SELF-SERVE SEAT DISTRIBUTION")}</span>
          </span>
          <h1>{t("自助领号", "Claim a Seat")}</h1>
          <p>{t("每人每台限领一个专属子账号，领取后自动绑定对账，可在「我的账号」随时查看凭据。", "Claim one dedicated subaccount per platform. Credentials auto-link to your account for transparent billing.")}</p>
        </div>
        <div className={css.heroActions}>
          <RefreshSeats />
          <Link className="pf-btn pf-secondary" href="/unsettled">
            <Icon name="compare" size={14} />
            <span>{t("已有账号绑定", "Link existing")}</span>
          </Link>
          {user ? (
            <Link className="pf-btn" href="/me?tab=seats">
              <Icon name="user" size={15} />
              <span>{t(`我的已领 (${own.size})`, `My seats (${own.size})`)}</span>
            </Link>
          ) : (
            <Link className="pf-btn" href={signInHref(returnPath)}>
              <Icon name="user" size={15} />
              <span>{t("会员登录", "Sign in")}</span>
            </Link>
          )}
        </div>
      </header>

      {/* 3-Card Live KPI Summary Strip */}
      <section className={css.kpiGrid} aria-label={t("领号概览", "Seat claim summary")}>
        <div className={css.kpiCard}>
          <div className={css.kpiTop}>
            <span>{t("开放领号号台", "Platforms open")}</span>
            <span className={css.kpiHalo} aria-hidden="true"><span /></span>
          </div>
          <div className={css.kpiVal}>
            <strong>{available.length}</strong>
            <small>/ {stations.length} {t("台", "total")}</small>
          </div>
          <p className={css.kpiDesc}>
            {available.length > 0
              ? t("号池实时开放中 · 即领即用", "Open now · Instant credential assignment")
              : t("已领号台不重复展示在下方列表", "Claimed platforms move to My Account")}
          </p>
        </div>

        <div className={css.kpiCard}>
          <div className={css.kpiTop}>
            <span>{t("当前可领总席位", "Available seats")}</span>
            <em className={css.kpiTag} data-tone={totalSeats > 0 ? "emerald" : "amber"}>
              {totalSeats > 0 ? t("实时放号", "In stock") : t("实时轮候", "Live queue")}
            </em>
          </div>
          <div className={css.kpiVal}>
            <strong>{totalSeats.toLocaleString(locale)}</strong>
            <small>{t("席", "seats")}</small>
          </div>
          <p className={css.kpiDesc}>
            {totalSeats > 0
              ? t("点击下方号台卡片即可分配子号", "Select any open platform card below")
              : t("管理员补号后刷新即可第一时间领取", "New seats appear automatically upon restock")}
          </p>
        </div>

        <div className={css.kpiCard}>
          <div className={css.kpiTop}>
            <span>{t("我的账号状态", "Account status")}</span>
            <em className={css.kpiTag} data-tone={user ? "emerald" : "neutral"}>
              {user ? t("已就绪", "Ready") : t("待登录", "Guest")}
            </em>
          </div>
          <div className={css.kpiVal}>
            <strong>{user ? own.size : "—"}</strong>
            <small>{user ? t("席已领", "claimed") : t("未登录", "sign in required")}</small>
          </div>
          <p className={css.kpiDesc}>
            {user ? (
              <Link href="/me?tab=seats" className={css.kpiLink}>
                {t(`${user.name} · 查看已领账号与密码`, `${user.name} · View credentials`)} <InlineIcon name="arrow" />
              </Link>
            ) : (
              <Link href={signInHref(returnPath)} className={css.kpiLink}>
                {t("登录或注册会员后即可自助领号", "Sign in to claim seats")} <InlineIcon name="arrow" />
              </Link>
            )}
          </p>
        </div>
      </section>

      {query.station && !target && (
        <div className={css.alertBanner} id="claim-selected" tabIndex={-1} role="status">
          <Icon name="info" size={16} />
          <span>{t("所选的号台已下架或不存在，请选择其他开放中的号台。", "The selected platform was removed or doesn't exist. Choose another platform.")}</span>
        </div>
      )}

      {/* Available Station Cards or Refined Empty Queue Card */}
      <section className={css.availableSection} aria-label={t("号台库存", "Platform availability")}>
        {!available.length ? (
          <div className={css.emptyState}>
            <span className={css.emptyIcon} aria-hidden="true"><Icon name="ticket" size={24} /></span>
            <div className={css.emptyText}>
              <h2>{t("当前暂无可新领的席位", "No claimable seats at the moment")}</h2>
              <p role="status">{emptyMessage}</p>
            </div>
            <div className={css.emptyActions}>
              <Link className="pf-btn" href="/">
                <Icon name="home" size={15} />
                <span>{t("查看实时行情", "Live market")}</span>
              </Link>
              <Link className="pf-btn pf-secondary" href="/unsettled">
                <Icon name="compare" size={15} />
                <span>{t("绑定已有外站账号", "Link external account")}</span>
              </Link>
              {own.size > 0 && (
                <Link className="pf-btn pf-secondary" href="/me?tab=seats">
                  <Icon name="user" size={15} />
                  <span>{t("查看我的已领账号", "View My Account")}</span>
                </Link>
              )}
            </div>
          </div>
        ) : (
          <div className={css.cards}>{available.map(renderCard)}</div>
        )}
      </section>

      {/* Bottom 2-Column Bento Section: Auth / Member Hub + 3-Step Claim Guide */}
      <div className={css.bottomGrid}>
        <div className={css.loginCol}>
          {user ? (
            <section className={`${css.panel} ${css.memberSummaryCard}`}>
              <div className={css.memberBadgeRow}>
                <span className={css.memberAvatar} aria-hidden="true"><Icon name="user" size={18} /></span>
                <div>
                  <h2>{user.name}</h2>
                  <p>{t(`当前已领取 ${own.size} 个号台席位 · 收款资料已验证`, `${own.size} ${own.size === 1 ? "seat" : "seats"} claimed · Payout verified`)}</p>
                </div>
              </div>
              <div className={css.memberQuickGrid}>
                <Link href="/me?tab=seats" className={css.memberQuickTile}>
                  <strong>{t("已领账号与密码", "Claimed seats")}</strong>
                  <span>{t("复制子号凭据与查看套餐", "Copy credentials & plans")} <InlineIcon name="arrow" /></span>
                </Link>
                <Link href="/unsettled" className={css.memberQuickTile}>
                  <strong>{t("外站账号绑定", "External bindings")}</strong>
                  <span>{t("接入已有 APIHub / G1 / 袋鼠 / Supper / TMD / NonoAPI 账号", "Link existing supplier accounts")} <InlineIcon name="arrow" /></span>
                </Link>
                <Link href="/bills" className={css.memberQuickTile}>
                  <strong>{t("我的结算账单", "Settlement bills")}</strong>
                  <span>{t("核对每日跑量与申请提现", "Verify usage & withdraw")} <InlineIcon name="arrow" /></span>
                </Link>
                <Link href="/me?tab=account" className={css.memberQuickTile}>
                  <strong>{t("收款与安全设置", "Payout & 2FA")}</strong>
                  <span>{t("管理收款地址、Telegram 与两步验证", "Manage wallet, Telegram & MFA")} <InlineIcon name="arrow" /></span>
                </Link>
              </div>
            </section>
          ) : (
            <section className={`${css.panel} ${css.memberSummaryCard}`}>
              <div className={css.memberBadgeRow}>
                <span className={css.memberAvatar} aria-hidden="true"><Icon name="user" size={18} /></span>
                <div>
                  <h2>{t("暂未登录", "Not signed in")}</h2>
                  <p>{t("当前已领取 0 个号台席位 · 收款资料已验证", "0 seats claimed · Payout verified")}</p>
                </div>
              </div>
              <div className={css.memberQuickGrid}>
                <Link href={signInHref("/me?tab=seats")} className={css.memberQuickTile}>
                  <strong>{t("已领账号与密码", "Claimed seats")}</strong>
                  <span>{t("复制子号凭据与查看套餐", "Copy credentials & plans")} <InlineIcon name="arrow" /></span>
                </Link>
                <Link href={signInHref("/unsettled")} className={css.memberQuickTile}>
                  <strong>{t("外站账号绑定", "External bindings")}</strong>
                  <span>{t("接入已有 APIHub / G1 / 袋鼠 / Supper / TMD / NonoAPI 账号", "Link existing supplier accounts")} <InlineIcon name="arrow" /></span>
                </Link>
                <Link href={signInHref("/bills")} className={css.memberQuickTile}>
                  <strong>{t("我的结算账单", "Settlement bills")}</strong>
                  <span>{t("核对每日跑量与申请提现", "Verify usage & withdraw")} <InlineIcon name="arrow" /></span>
                </Link>
                <Link href={signInHref("/me?tab=account")} className={css.memberQuickTile}>
                  <strong>{t("收款与安全设置", "Payout & 2FA")}</strong>
                  <span>{t("管理收款地址、Telegram 与两步验证", "Manage wallet, Telegram & MFA")} <InlineIcon name="arrow" /></span>
                </Link>
              </div>
            </section>
          )}
        </div>

        <section className={`${css.panel} ${css.guideCard}`}>
          <div className={css.guideHead}>
            <h2>{t("领取前须知与接入流程", "How seat claiming works")}</h2>
            <Link className="pf-textlink" href="/platforms">
              {t("对比全部号台", "Compare platforms")} <InlineIcon name="arrow" />
            </Link>
          </div>
          <ol className={css.guideList}>
            {guideSteps.map(([num, title, desc]) => (
              <li key={num}>
                <span className={css.guideNum} aria-hidden="true">{num}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </PortalShell>
  );
}
