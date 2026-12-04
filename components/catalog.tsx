"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  CollectionStatus,
  PublicStation,
  ServiceType,
  SiteSettings,
} from "../lib/types";

interface CatalogProps {
  stations: PublicStation[];
  settings: SiteSettings;
}

interface Filters {
  search: string;
  types: ServiceType[];
  models: string[];
  accounts: string[];
  statuses: CollectionStatus[];
}

const statusLabels: Record<CollectionStatus, string> = {
  unknown: "状态待确认",
  collecting: "收量中",
  paused: "暂停收量",
  full: "暂时已满",
};

const serviceLabels: Record<ServiceType, string> = {
  coding: "Coding",
  distillation: "蒸馏",
};

const statusOrder: Record<CollectionStatus, number> = {
  collecting: 0,
  unknown: 1,
  full: 2,
  paused: 3,
};

const emptyFilters: Filters = {
  search: "",
  types: [],
  models: [],
  accounts: [],
  statuses: [],
};

function readFilters(search: string): Filters {
  const params = new URLSearchParams(search);
  const allowedTypes = new Set<ServiceType>(["coding", "distillation"]);
  const allowedStatuses = new Set<CollectionStatus>([
    "unknown",
    "collecting",
    "paused",
    "full",
  ]);

  return {
    search: params.get("q")?.trim() ?? "",
    types: params
      .getAll("type")
      .filter((value): value is ServiceType =>
        allowedTypes.has(value as ServiceType),
      ),
    models: params.getAll("model"),
    accounts: params.getAll("account"),
    statuses: params
      .getAll("status")
      .filter((value): value is CollectionStatus =>
        allowedStatuses.has(value as CollectionStatus),
      ),
  };
}

function writeFilters(filters: Filters) {
  const params = new URLSearchParams();
  if (filters.search) params.set("q", filters.search);
  filters.types.forEach((value) => params.append("type", value));
  filters.models.forEach((value) => params.append("model", value));
  filters.accounts.forEach((value) => params.append("account", value));
  filters.statuses.forEach((value) => params.append("status", value));

  const query = params.toString();
  const nextUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", nextUrl);
}

function toggleValue<T extends string>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

function getStatusLabel(status: CollectionStatus) {
  return statusLabels[status];
}

function getUpdatedAt(value: string | null) {
  if (!value) return "更新时间待核对";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "更新时间待核对";

  return `${new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date)} 北京时间`;
}

function formatStation(station: PublicStation, siteUrl: string) {
  const quoteLines = [...station.quotes]
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map((quote) => {
      const name = quote.label ? `${quote.label}：` : "";
      const unit = quote.unitText ? ` / ${quote.unitText}` : "";
      const note = quote.note ? `（${quote.note}）` : "";
      return `${name}${quote.amount}${unit}${note}`;
    });

  const lines = [
    `😃${station.name}｜${getStatusLabel(station.collectionStatus)}`,
    `💲价格：${quoteLines.join("；") || "待补充"}`,
    `💰类型：${station.serviceTypes.map((type) => serviceLabels[type]).join(" + ") || "待补充"}`,
    `🤖模型：${station.modelDescription || "待补充"}`,
    `🔔要求：${station.requirementText || "待补充"}`,
    `查看详情：${siteUrl.replace(/\/$/, "")}/stations/${encodeURIComponent(station.id)}`,
  ];

  if (station.publicNote) lines.push(`备注：${station.publicNote}`);
  return lines.join("\n");
}

function buildAnnouncement(
  stations: PublicStation[],
  settings: SiteSettings,
  siteUrl: string,
) {
  const lines = [
    `🔥 ${settings.siteName || "CCMAX + Gemini 跑付"}`,
    settings.introduction,
    ...stations.map((station) => formatStation(station, siteUrl)),
  ].filter(Boolean);

  if (settings.cooperationText) lines.push(settings.cooperationText);
  if (siteUrl) lines.push(`查看详情：${siteUrl}`);
  if (settings.channelUrl) lines.push(`关注频道：${settings.channelUrl}`);
  if (settings.contactUrl) lines.push(`联系咨询：${settings.contactUrl}`);
  return lines.join("\n\n");
}

interface FilterGroupProps<T extends string> {
  label: string;
  options: { value: T; label: string }[];
  selected: T[];
  onToggle: (value: T) => void;
}

function FilterGroup<T extends string>({
  label,
  options,
  selected,
  onToggle,
}: FilterGroupProps<T>) {
  const selectedCount = selected.length;

  return (
    <details className="catalog-filter">
      <summary>
        {label}
        {selectedCount > 0 && <span className="filter-count">{selectedCount}</span>}
        <span className="filter-chevron" aria-hidden="true">
          ⌄
        </span>
      </summary>
      <div className="filter-options">
        {options.length === 0 ? (
          <p className="filter-empty">暂时没有可选项</p>
        ) : (
          options.map((option) => (
            <label className="filter-option" key={option.value}>
              <input
                type="checkbox"
                checked={selected.includes(option.value)}
                onChange={() => onToggle(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))
        )}
      </div>
    </details>
  );
}

export default function Catalog({ stations, settings }: CatalogProps) {
  const router = useRouter();
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [copyMessage, setCopyMessage] = useState("");
  const [copyFallback, setCopyFallback] = useState("");
  const [hasLoadedFilters, setHasLoadedFilters] = useState(false);

  useEffect(() => {
    const syncFromUrl = () => setFilters(readFilters(window.location.search));
    syncFromUrl();
    setHasLoadedFilters(true);
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  useEffect(() => {
    if (!hasLoadedFilters) return;
    writeFilters(filters);
  }, [filters, hasLoadedFilters]);

  useEffect(() => {
    const refreshVisiblePage = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const refreshWhenVisible = () => router.refresh();
    const interval = window.setInterval(refreshVisiblePage, 30_000);

    document.addEventListener("visibilitychange", refreshVisiblePage);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshVisiblePage);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [router]);

  const publicStations = stations;

  useEffect(() => {
    const publicIds = new Set(publicStations.map((station) => station.id));
    setSelectedIds((current) => current.filter((id) => publicIds.has(id)));
  }, [publicStations]);

  const sortedStations = useMemo(
    () =>
      [...publicStations].sort((left, right) => {
        const statusDifference =
          statusOrder[left.collectionStatus] - statusOrder[right.collectionStatus];
        if (statusDifference !== 0) return statusDifference;
        if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1;
        return (
          left.sortOrder - right.sortOrder || left.id.localeCompare(right.id)
        );
      }),
    [publicStations],
  );

  const modelOptions = useMemo(
    () => [...new Set(publicStations.flatMap((station) => station.modelTags))].sort(),
    [publicStations],
  );
  const accountOptions = useMemo(
    () => [...new Set(publicStations.flatMap((station) => station.accountTags))].sort(),
    [publicStations],
  );

  const visibleStations = useMemo(() => {
    const search = filters.search.trim().toLocaleLowerCase("zh-CN");

    return sortedStations.filter((station) => {
      if (search && !station.name.toLocaleLowerCase("zh-CN").includes(search)) {
        return false;
      }
      if (
        filters.types.length > 0 &&
        !filters.types.some((type) => station.serviceTypes.includes(type))
      ) {
        return false;
      }
      if (
        filters.models.length > 0 &&
        !filters.models.some((model) => station.modelTags.includes(model))
      ) {
        return false;
      }
      if (
        filters.accounts.length > 0 &&
        !filters.accounts.some((account) => station.accountTags.includes(account))
      ) {
        return false;
      }
      if (
        filters.statuses.length > 0 &&
        !filters.statuses.includes(station.collectionStatus)
      ) {
        return false;
      }
      return true;
    });
  }, [filters, sortedStations]);

  const collectingCount = publicStations.filter(
    (station) => station.collectionStatus === "collecting",
  ).length;
  const lastPublicUpdate = [
    settings.updatedAt,
    ...publicStations.map((station) => station.publicUpdatedAt ?? ""),
  ]
    .filter(Boolean)
    .sort()
    .at(-1) ?? "";
  const checkedCount = visibleStations.filter((station) =>
    selectedIds.includes(station.id),
  ).length;
  const hasFilters =
    Boolean(filters.search) ||
    filters.types.length > 0 ||
    filters.models.length > 0 ||
    filters.accounts.length > 0 ||
    filters.statuses.length > 0;

  function updateFilters(update: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  function clearFilters() {
    setFilters(emptyFilters);
  }

  function toggleSelection(id: string) {
    setSelectedIds((current) => toggleValue(current, id));
  }

  async function copyAnnouncement(targetStations: PublicStation[]) {
    if (targetStations.length === 0) {
      setCopyFallback("");
      setCopyMessage("当前没有可复制的号台信息");
      return;
    }

    const siteUrl = settings.siteUrl || window.location.origin;
    const announcement = buildAnnouncement(targetStations, settings, siteUrl);
    setCopyFallback("");

    try {
      await navigator.clipboard.writeText(announcement);
      setCopyMessage(`已复制 ${targetStations.length} 个号台的信息`);
    } catch {
      setCopyFallback(announcement);
      setCopyMessage("浏览器未允许访问剪贴板，可手动复制下方内容");
    }
  }

  const activeFiltersCount =
    filters.types.length +
    filters.models.length +
    filters.accounts.length +
    filters.statuses.length;

  return (
    <main className="catalog-page">
      <div className="catalog-shell">
        <header className="site-header">
          <a className="brand-lockup" href="#top" aria-label="回到首页顶部">
            <span className="brand-mark" aria-hidden="true">
              C
            </span>
            <span className="brand-name">{settings.siteName || "CCMAX + Gemini"}</span>
          </a>
          <nav className="header-links" aria-label="站点导航">
            <a href="#stations">号台目录</a>
            {settings.channelUrl && (
              <a href={settings.channelUrl} target="_blank" rel="noreferrer">
                关注频道 <span aria-hidden="true">↗</span>
              </a>
            )}
            {settings.contactUrl && (
              <a href={settings.contactUrl} target="_blank" rel="noreferrer">
                联系咨询 <span aria-hidden="true">↗</span>
              </a>
            )}
          </nav>
        </header>

        <section className="hero" id="top">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="live-dot" aria-hidden="true" />
              长期合作 · 多台可选
            </div>
            <h1>
              让手上的额度
              <br />
              <span>找到合适的号台。</span>
            </h1>
            <p>
              {settings.introduction ||
                "Coding / 蒸馏，多种类型可选。查看报价与要求，找到合适的合作方式。"}
            </p>
            <a className="hero-link" href="#stations">
              浏览当前号台 <span aria-hidden="true">↓</span>
            </a>
          </div>
          <div className="hero-card" aria-label="号台信息统计">
            <div className="hero-card-orbit" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="hero-card-content">
              <p className="hero-card-label">当前公开号台</p>
              <p className="hero-card-value">{String(publicStations.length).padStart(2, "0")}</p>
              <div className="hero-card-footer">
                <span className="hero-card-pulse" aria-hidden="true" />
                {collectingCount} 个正在收量
              </div>
            </div>
          </div>
        </section>

        {settings.announcement && (
          <aside className="announcement" aria-label="站点公告">
            <span className="announcement-label">公告</span>
            <p>{settings.announcement}</p>
          </aside>
        )}

        <section className="directory" id="stations">
          <div className="directory-heading">
            <div>
              <p className="section-kicker">号台目录</p>
              <h2>选择适合你的合作方式</h2>
            </div>
            <p className="directory-count">
              展示 <strong>{visibleStations.length}</strong> / {publicStations.length} 个号台
            </p>
          </div>
          <p className="directory-updated">
            {lastPublicUpdate
              ? `信息更新于 ${getUpdatedAt(lastPublicUpdate)}`
              : "尚无已发布的号台信息"}
          </p>

          <div className="catalog-toolbar">
            <label className="search-field">
              <span className="search-icon" aria-hidden="true">
                <svg viewBox="0 0 20 20" fill="none">
                  <circle cx="8.7" cy="8.7" r="5.7" />
                  <path d="m13 13 4 4" />
                </svg>
              </span>
              <span className="sr-only">搜索号台名称</span>
              <input
                type="search"
                value={filters.search}
                onChange={(event) => updateFilters({ search: event.target.value })}
                placeholder="搜索号台名称…"
              />
            </label>

            <div className="filter-list" aria-label="筛选号台">
              <FilterGroup
                label="业务类型"
                options={([
                  { value: "coding", label: "Coding" },
                  { value: "distillation", label: "蒸馏" },
                ] satisfies { value: ServiceType; label: string }[])}
                selected={filters.types}
                onToggle={(value) => updateFilters({ types: toggleValue(filters.types, value) })}
              />
              <FilterGroup
                label="模型"
                options={modelOptions.map((value) => ({ value, label: value }))}
                selected={filters.models}
                onToggle={(value) => updateFilters({ models: toggleValue(filters.models, value) })}
              />
              <FilterGroup
                label="号型"
                options={accountOptions.map((value) => ({ value, label: value }))}
                selected={filters.accounts}
                onToggle={(value) =>
                  updateFilters({ accounts: toggleValue(filters.accounts, value) })
                }
              />
              <FilterGroup
                label="收量状态"
                options={Object.entries(statusLabels).map(([value, label]) => ({
                  value: value as CollectionStatus,
                  label,
                }))}
                selected={filters.statuses}
                onToggle={(value) =>
                  updateFilters({ statuses: toggleValue(filters.statuses, value) })
                }
              />
              {hasFilters && (
                <button className="clear-filters" type="button" onClick={clearFilters}>
                  清除筛选
                  {activeFiltersCount > 0 && <span>+搜索</span>}
                </button>
              )}
            </div>

            <button
              className="copy-all-button"
              type="button"
              onClick={() =>
                copyAnnouncement(
                  publicStations.filter((station) => station.collectionStatus === "collecting"),
                )
              }
            >
              <span aria-hidden="true">▤</span> 复制收量中号台
            </button>
            {hasFilters && (
              <button
                className="copy-filtered-button"
                type="button"
                onClick={() => copyAnnouncement(visibleStations)}
              >
                复制当前结果
              </button>
            )}
          </div>

          {(copyMessage || copyFallback) && (
            <div className="copy-feedback" aria-live="polite">
              <p>{copyMessage}</p>
              {copyFallback && (
                <textarea
                  aria-label="可手动复制的号台信息"
                  readOnly
                  value={copyFallback}
                  onFocus={(event) => event.currentTarget.select()}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setCopyMessage("");
                  setCopyFallback("");
                }}
                aria-label="关闭复制提示"
              >
                ×
              </button>
            </div>
          )}

          {selectedIds.length > 0 && (
            <div className="selection-bar">
              <span>
                已选择 <strong>{selectedIds.length}</strong> 个号台
                {checkedCount !== selectedIds.length && "（部分筛选结果已隐藏）"}
              </span>
              <div>
                <button
                  type="button"
                  className="selection-copy"
                  onClick={() =>
                    copyAnnouncement(
                      publicStations.filter((station) => selectedIds.includes(station.id)),
                    )
                  }
                >
                  复制已选内容
                </button>
                <button type="button" onClick={() => setSelectedIds([])}>
                  取消选择
                </button>
              </div>
            </div>
          )}

          {visibleStations.length > 0 ? (
            <div className="station-grid">
              {visibleStations.map((station) => {
                const status = station.collectionStatus;
                const statusClass = `status-${status}`;

                return (
                  <article className="station-card" key={station.id}>
                    <div className="station-card-topline">
                      <label className="station-select">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(station.id)}
                          onChange={() => toggleSelection(station.id)}
                          aria-label={`选择${station.name}`}
                        />
                        <span>选择</span>
                      </label>
                      <span className={`status-badge ${statusClass}`}>
                        <span className="status-dot" aria-hidden="true" />
                        {getStatusLabel(status)}
                      </span>
                    </div>

                    <div className="station-title-row">
                      <h3>{station.name}</h3>
                      {station.isPinned && <span className="pinned-label">推荐</span>}
                    </div>

                    <div className="quote-block" aria-label="号台报价">
                      {station.quotes.length > 0 ? (
                        [...station.quotes]
                          .sort((left, right) => left.sortOrder - right.sortOrder)
                          .map((quote) => (
                            <div className="quote-row" key={quote.id}>
                              {quote.label && <span className="quote-label">{quote.label}</span>}
                              <span className="quote-amount">{quote.amount}</span>
                              {quote.unitText && <span className="quote-unit">/ {quote.unitText}</span>}
                              {quote.note && <span className="quote-note">{quote.note}</span>}
                            </div>
                          ))
                      ) : (
                        <span className="quote-pending">报价待补充</span>
                      )}
                    </div>

                    <div className="station-meta">
                      <div className="station-meta-row">
                        <span className="meta-label">类型</span>
                        <div className="tag-list">
                          {station.serviceTypes.length > 0 ? (
                            station.serviceTypes.map((type) => (
                              <span className="type-tag" key={type}>
                                {serviceLabels[type]}
                              </span>
                            ))
                          ) : (
                            <span className="meta-pending">待补充</span>
                          )}
                        </div>
                      </div>
                      <div className="station-meta-row">
                        <span className="meta-label">模型</span>
                        <div>
                          <p className="meta-description">
                            {station.modelDescription || "模型说明待补充"}
                          </p>
                          {station.modelTags.length > 0 && (
                            <div className="tag-list subtle-tags">
                              {station.modelTags.map((tag) => (
                                <span className="subtle-tag" key={tag}>
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="station-meta-row">
                        <span className="meta-label">要求</span>
                        <div>
                          <p className="meta-description requirement-text">
                            {station.requirementText || "号型要求待补充"}
                          </p>
                          {station.accountTags.length > 0 && (
                            <div className="tag-list subtle-tags">
                              {station.accountTags.map((tag) => (
                                <span className="subtle-tag" key={tag}>
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {station.publicNote && <p className="station-note">{station.publicNote}</p>}

                    <div className="station-card-footer">
                      <span>{getUpdatedAt(station.publicUpdatedAt)}</span>
                      <div className="station-actions">
                        <a className="detail-link" href={`/stations/${encodeURIComponent(station.id)}`}>
                          查看详情 <span aria-hidden="true">↗</span>
                        </a>
                        <button
                          className="copy-station-button"
                          type="button"
                          onClick={() => copyAnnouncement([station])}
                        >
                          复制信息 <span aria-hidden="true">↗</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <span className="empty-mark" aria-hidden="true">
                ⌕
              </span>
              <h3>{publicStations.length === 0 ? "号台信息整理中" : "暂无符合条件的号台"}</h3>
              <p>
                {publicStations.length === 0
                  ? "确认后的号台信息会在这里更新。"
                  : "试试更换关键词，或清除筛选条件。"}
              </p>
              {hasFilters && (
                <button type="button" onClick={clearFilters}>
                  清空筛选
                </button>
              )}
              {settings.channelUrl && publicStations.length === 0 && (
                <a href={settings.channelUrl} target="_blank" rel="noreferrer">
                  关注频道 <span aria-hidden="true">↗</span>
                </a>
              )}
            </div>
          )}
        </section>

        {settings.cooperationText && (
          <section className="cooperation-note">
            <div>
              <p className="section-kicker">合作说明</p>
              <h2>长期收量，持续合作</h2>
            </div>
            <p>{settings.cooperationText}</p>
          </section>
        )}

        <footer className="site-footer">
          <a className="footer-brand" href="#top">
            {settings.siteName || "CCMAX + Gemini"}
          </a>
          <span>号台信息以页面最新展示为准</span>
          {settings.channelUrl && (
            <a href={settings.channelUrl} target="_blank" rel="noreferrer">
              Telegram 频道 <span aria-hidden="true">↗</span>
            </a>
          )}
        </footer>
      </div>
    </main>
  );
}
