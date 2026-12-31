import Link from "next/link";
import { redirect } from "next/navigation";
import { MemberLogin } from "@/components/member-login";
import { PortalShell } from "@/components/portal-shell";
import { getSnapshots } from "@/lib/external-snapshots";
import { displayContent } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { getMarket } from "@/lib/market";
import { currentMember, memberDestination } from "@/lib/members";
import { getSettlementProfile, hasPayoutAddress } from "@/lib/settlement-profile";
import { bindingProviderOf } from "@/lib/binding-types";
import { stationBindingProvider } from "@/lib/station-provider";
import { memberBindings } from "@/lib/station-bindings";
import { BindingForm } from "../claim/binding-form";
import { BykeyQueryForm } from "../claim/bykey-query-form";
import { One19BindingForm } from "../claim/one19-binding-form";
import { G1BindingForm } from "../claim/g1-binding-form";
import { KangarooBindingForm } from "../claim/kangaroo-binding-form";
import { SupperBindingForm } from "../claim/supper-binding-form";
import { TmdBindingForm } from "../claim/tmd-binding-form";
import { NonoapiBindingForm } from "../claim/nonoapi-binding-form";
import { Gateway8088BindingForm } from "../claim/8088-binding-form";
import { XlinkBindingForm } from "../claim/xlink-binding-form";
import { Lk999BindingForm } from "../claim/lk999-binding-form";
import { ProviderTabs, type ProviderTabId } from "./provider-tabs";
import styles from "../claim/binding.module.css";
import seats from "../claim/seats.module.css";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("账号绑定 · 跑付平台", "Account linking · Paofu"), robots: { index: false, follow: false }, referrer: "no-referrer" as const };
}

export default async function UnsettledPage({ searchParams }: { searchParams: Promise<{ station?: string; tab?: string }> }) {
  const [member, { locale, t }, query] = await Promise.all([currentMember(), getI18n(), searchParams]);
  const station = typeof query.station === "string" && /^[\w-]{1,128}$/.test(query.station) ? query.station : "";
  const next = memberDestination(station ? `/unsettled?station=${station}` : "/unsettled");
  const title = t("账号绑定", "Account linking");
  if (!member) return <PortalShell member={null}>
    <MemberLogin next={next} />
  </PortalShell>;
  if (!hasPayoutAddress(await getSettlementProfile(member.id))) redirect(`/me?next=${encodeURIComponent(next)}`);

  const [history, requests, market] = await Promise.all([
    getSnapshots(member.id).catch(() => null), memberBindings(member.id).catch(() => null), getMarket(),
  ]);
  const stations = market.stations.map(s => ({ id: s.id, name: displayContent(s.name, locale) }));
  const selected = stations.find(s => s.id === station)?.id;
  const english = locale === "en";
  const apiHubRequests = requests?.filter(item => bindingProviderOf(item) === "apihub") ?? null;
  const one19Requests = requests?.filter(item => bindingProviderOf(item) === "119") ?? null;
  const g1Requests = requests?.filter(item => bindingProviderOf(item) === "g1") ?? null;
  const kangarooRequests = requests?.filter(item => bindingProviderOf(item) === "kangaroo") ?? null;
  const supperRequests = requests?.filter(item => bindingProviderOf(item) === "supper") ?? null;
  const tmdRequests = requests?.filter(item => bindingProviderOf(item) === "tmd") ?? null;
  const nonoapiRequests = requests?.filter(item => bindingProviderOf(item) === "nonoapi") ?? null;
  const gateway8088Requests = requests?.filter(item => bindingProviderOf(item) === "8088") ?? null;
  const xlinkRequests = requests?.filter(item => bindingProviderOf(item) === "xlink") ?? null;
  const lk999Requests = requests?.filter(item => bindingProviderOf(item) === "lk999") ?? null;
  const stationProvider = market.stations.find(s => s.id === station) ? stationBindingProvider(market.stations.find(s => s.id === station)!) : null;
  const defaultTab: ProviderTabId = query.tab === "apihub" || query.tab === "bykey" || query.tab === "119" ||
    query.tab === "g1" || query.tab === "kangaroo" || query.tab === "supper" || query.tab === "tmd" ||
    query.tab === "nonoapi" || query.tab === "8088" || query.tab === "xlink" || query.tab === "lk999" ? query.tab
    : stationProvider === "119" || stationProvider === "g1" || stationProvider === "kangaroo" ||
      stationProvider === "supper" || stationProvider === "tmd" || stationProvider === "nonoapi" ||
      stationProvider === "bykey" || stationProvider === "8088" || stationProvider === "xlink" || stationProvider === "lk999" ? stationProvider
    : "apihub";
  return <PortalShell member={member}>
    <div className={seats.heading}>
      <div>
        <h1>{title}</h1>
        <p>{t("绑定并验证各平台账号，每个平台只保留最近一次成功查询的脱敏摘要。", "Link and verify accounts on each platform. Only the most recent masked summary for each service is kept.")}</p>
      </div>
      <div className={seats.buttons}>
        <Link className="pf-btn pf-secondary" href="/me?tab=seats">{t("账号管理", "Manage accounts")}</Link>
        <Link className="pf-btn pf-secondary" href="/bills">{t("本站账单", "Site bills")}</Link>
      </div>
    </div>
    {!history && <p role="alert">{t("历史摘要暂时无法读取，仍可重新查询。", "Saved results are unavailable. You can still run a new lookup.")}</p>}
    {station && !selected && <p role="status">{t("原号台已下架或不存在，申请绑定时请选择其他号台。", "The requested platform is no longer available. Choose another when linking.")}</p>}
    <ProviderTabs defaultTab={defaultTab} ariaLabel={t("查询平台", "Balance providers")} tabs={[
      { id: "apihub", label: "APIHub", content:
        <section id="apihub" className={`${seats.panel} ${styles.section}`} aria-labelledby="api-title" tabIndex={-1}>
          <h2 id="api-title">APIHub</h2>
          <BindingForm key={`api:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={apiHubRequests} initial={history?.find(row => row.provider === "apihub") ?? null} />
        </section> },
      { id: "bykey", label: t("量序云", "Liangxu"), content:
        <section id="bykey" className={`${seats.panel} ${styles.section}`} aria-labelledby="bykey-title" tabIndex={-1}>
          <h2 id="bykey-title">{t("量序云", "Liangxu")}</h2>
          <BykeyQueryForm key={`bykey:${member.id}`} memberId={member.id} english={english}
            initial={history?.find(row => row.provider === "bykey") ?? null} />
        </section> },
      { id: "119", label: t("119平台", "119 platform"), content:
        <section id="119" className={`${seats.panel} ${styles.section}`} aria-labelledby="119-title" tabIndex={-1}>
          <h2 id="119-title">{t("119平台", "119 platform")}</h2>
          <One19BindingForm key={`119:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={one19Requests} initial={history?.find(row => row.provider === "119") ?? null} />
        </section> },
      { id: "g1", label: t("G1平台", "G1 platform"), content:
        <section id="g1" className={`${seats.panel} ${styles.section}`} aria-labelledby="g1-title" tabIndex={-1}>
          <h2 id="g1-title">{t("G1平台", "G1 platform")}</h2>
          <G1BindingForm key={`g1:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={g1Requests} initial={history?.find(row => row.provider === "g1") ?? null} />
        </section> },
      { id: "kangaroo", label: t("袋鼠总供货商", "Kangaroo supplier"), content:
        <section id="kangaroo" className={`${seats.panel} ${styles.section}`} aria-labelledby="kangaroo-title" tabIndex={-1}>
          <h2 id="kangaroo-title">{t("袋鼠总供货商", "Kangaroo supplier")}</h2>
          <KangarooBindingForm key={`kangaroo:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={kangarooRequests} initial={history?.find(row => row.provider === "kangaroo") ?? null} />
        </section> },
      { id: "supper", label: t("Supper 总供应商", "Supper supplier"), content:
        <section id="supper" className={`${seats.panel} ${styles.section}`} aria-labelledby="supper-title" tabIndex={-1}>
          <h2 id="supper-title">{t("Supper 总供应商", "Supper supplier")}</h2>
          <SupperBindingForm key={`supper:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={supperRequests} initial={history?.find(row => row.provider === "supper") ?? null} />
        </section> },
      { id: "tmd", label: t("TMD 总供应商", "TMD supplier"), content:
        <section id="tmd" className={`${seats.panel} ${styles.section}`} aria-labelledby="tmd-title" tabIndex={-1}>
          <h2 id="tmd-title">{t("TMD 总供应商", "TMD supplier")}</h2>
          <TmdBindingForm key={`tmd:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={tmdRequests} initial={history?.find(row => row.provider === "tmd") ?? null} />
        </section> },
      { id: "nonoapi", label: t("NonoAPI 总供应商", "NonoAPI supplier"), content:
        <section id="nonoapi" className={`${seats.panel} ${styles.section}`} aria-labelledby="nonoapi-title" tabIndex={-1}>
          <h2 id="nonoapi-title">{t("NonoAPI 总供应商", "NonoAPI supplier")}</h2>
          <NonoapiBindingForm key={`nonoapi:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={nonoapiRequests} initial={history?.find(row => row.provider === "nonoapi") ?? null} />
        </section> },
      { id: "8088", label: t("8088 总供货商", "8088 supplier"), content:
        <section id="8088" className={`${seats.panel} ${styles.section}`} aria-labelledby="8088-title" tabIndex={-1}>
          <h2 id="8088-title">{t("8088 总供货商", "8088 supplier")}</h2>
          <Gateway8088BindingForm key={`8088:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={gateway8088Requests} initial={history?.find(row => row.provider === "8088") ?? null} />
        </section> },
      { id: "xlink", label: t("Xlink 总供应商", "Xlink supplier"), content:
        <section id="xlink" className={`${seats.panel} ${styles.section}`} aria-labelledby="xlink-title" tabIndex={-1}>
          <h2 id="xlink-title">{t("Xlink 总供应商", "Xlink supplier")}</h2>
          <XlinkBindingForm key={`xlink:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={xlinkRequests} initial={history?.find(row => row.provider === "xlink") ?? null} />
        </section> },
      { id: "lk999", label: t("lk999 总供应商", "lk999 supplier"), content:
        <section id="lk999" className={`${seats.panel} ${styles.section}`} aria-labelledby="lk999-title" tabIndex={-1}>
          <h2 id="lk999-title">{t("lk999 总供应商", "lk999 supplier")}</h2>
          <Lk999BindingForm key={`lk999:${member.id}`} memberId={member.id} english={english} stations={stations} selected={selected}
            requests={lk999Requests} initial={history?.find(row => row.provider === "lk999") ?? null} />
        </section> },
    ]} />
  </PortalShell>;
}
