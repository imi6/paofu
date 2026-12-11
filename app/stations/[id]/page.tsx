import Link from "next/link";
import { notFound } from "next/navigation";
import CopyInquiry from "@/components/copy-inquiry";
import { PlatformIcon } from "@/components/platform-icon";
import { getPublicStation, getSiteSettings } from "@/lib/db";
import { getStationPackageInfo } from "@/lib/station-package";
import type { CollectionStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const statusPresentation: Record<CollectionStatus, { label: string; style: string }> = {
  unknown: { label: "状态待确认", style: "detail-status-unknown" },
  collecting: { label: "收量中", style: "detail-status-active" },
  paused: { label: "暂停收量", style: "detail-status-paused" },
  full: { label: "暂时已满", style: "detail-status-full" },
};

function formatTimestamp(value: string | null) {
  if (!value) return "待更新";

  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "待更新";

  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Shanghai",
  }).format(date);
}

export default async function StationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const station = getPublicStation(id);
  if (!station) notFound();

  const settings = getSiteSettings();
  const status = statusPresentation[station.collectionStatus];
  const packageInfo = getStationPackageInfo(station);
  const pageUrl = settings.siteUrl
    ? `${settings.siteUrl.replace(/\/$/, "")}/stations/${station.id}`
    : "";

  return (
    <main className="detail-page">
      <header className="detail-header">
        <Link className="detail-brand" href="/">
          <span className="detail-brand-mark" aria-hidden="true">C</span>
          <span>{settings.siteName}</span>
        </Link>
        <Link className="detail-back-link" href="/">
          返回号台列表
        </Link>
      </header>

      <article className="detail-card">
        <div className="detail-card-topline">
          <span className="detail-kicker">号台详情</span>
          <span className={`detail-status ${status.style}`}>{status.label}</span>
        </div>

        <h1>{station.name}</h1>

        <section className="detail-section" aria-labelledby="detail-price-heading">
          <h2 id="detail-price-heading">报价</h2>
          <div className="detail-price-row">
            <div className="detail-quotes">
              {station.quotes.map((quote) => (
                <div className="detail-quote" key={quote.id}>
                  {quote.label ? <span>{quote.label}</span> : null}
                  <strong>{quote.amount}</strong>
                  {quote.priceIncreased ? (
                    <span className="price-increase-arrow" aria-label="价格上涨" title="价格上涨">↑</span>
                  ) : null}
                  <span>{quote.unitText ? `/ ${quote.unitText}` : "单位待确认"}</span>
                  {quote.note ? <small>{quote.note}</small> : null}
                </div>
              ))}
            </div>
            {station.instantSettlement ? (
              <span className="instant-settlement-badge">
                <span className="instant-settlement-icon" aria-hidden="true" />
                随时结算
              </span>
            ) : null}
          </div>
        </section>

        <section className="detail-section" aria-labelledby="detail-type-heading">
          <h2 id="detail-type-heading">业务类型</h2>
          <div className="detail-tags">
            {station.serviceTypes.map((type) => (
              <span className="detail-tag" key={type}>
                {type === "coding" ? "Coding" : "蒸馏"}
              </span>
            ))}
          </div>
        </section>

        {station.platformTags.length > 0 ? (
          <section className="detail-section" aria-labelledby="detail-platform-heading">
            <h2 id="detail-platform-heading">平台分组</h2>
            <div className="detail-tags">
              {station.platformTags.map((platform) => (
                <span className="detail-tag" key={platform} data-platform={platform}>
                  <PlatformIcon platform={platform} />
                  {platform}
                </span>
              ))}
            </div>
          </section>
        ) : null}

        <section className="detail-section" aria-labelledby="detail-model-heading">
          <h2 id="detail-model-heading">模型</h2>
          {station.modelTags.length > 0 ? (
            <div className="detail-tags">
              {station.modelTags.map((tag) => (
                <span className="detail-tag" key={tag}>{tag}</span>
              ))}
            </div>
          ) : <p>{station.modelDescription || "模型待补充"}</p>}
        </section>

        <section className="detail-section" aria-labelledby="detail-package-heading">
          <h2 id="detail-package-heading">套餐</h2>
          {packageInfo.description ? <p>{packageInfo.description}</p> : null}
          {packageInfo.tags.length > 0 ? (
            <div className="detail-tags">
              {packageInfo.tags.map((tag) => (
                <span className="detail-tag" key={tag}>{tag}</span>
              ))}
            </div>
          ) : null}
        </section>

        {station.websiteUrl ? (
          <section className="detail-section" aria-labelledby="detail-website-heading">
            <h2 id="detail-website-heading">访问网址</h2>
            <a className="detail-website-link" href={station.websiteUrl} target="_blank" rel="noopener noreferrer">
              打开访问网址 <span aria-hidden="true">↗</span>
            </a>
          </section>
        ) : null}

        {station.publicNote ? (
          <section className="detail-section" aria-labelledby="detail-note-heading">
            <h2 id="detail-note-heading">说明</h2>
            <p>{station.publicNote}</p>
          </section>
        ) : null}

        <p className="detail-updated">信息更新于 {formatTimestamp(station.publicUpdatedAt)}</p>
        <CopyInquiry station={station} pageUrl={pageUrl} />
      </article>

      <footer className="detail-footer">
        {settings.channelUrl ? (
          <a href={settings.channelUrl} target="_blank" rel="noreferrer">
            关注频道
          </a>
        ) : null}
        <span>报价及套餐以最新页面信息为准</span>
      </footer>
    </main>
  );
}
