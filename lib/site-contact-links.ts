import "server-only";

import { normalizeUrl } from "./db";
import { getDatabase } from "./mysql";
import type { SiteContactLinks } from "./types";

export type { SiteContactLinks };

export const defaultSiteContactLinks: SiteContactLinks = {
  telegramUrl: "",
  serviceUrl: "",
};

export async function getSiteContactLinks(): Promise<SiteContactLinks> {
  const row = await getDatabase().prepare(
    "SELECT telegram_url, service_url FROM site_contact_links WHERE id=1",
  ).get<{ telegram_url: string; service_url: string }>();
  if (!row) return { ...defaultSiteContactLinks };
  return {
    telegramUrl: String(row.telegram_url ?? ""),
    serviceUrl: String(row.service_url ?? ""),
  };
}

export async function saveSiteContactLinks(input: Partial<SiteContactLinks>): Promise<SiteContactLinks> {
  const next: SiteContactLinks = {
    telegramUrl: normalizeUrl(input.telegramUrl, "TG 频道链接"),
    serviceUrl: normalizeUrl(input.serviceUrl, "在线客服链接"),
  };
  await getDatabase().prepare(`
    INSERT INTO site_contact_links (id, telegram_url, service_url, updated_at)
    VALUES (1, ?, ?, ?)
    ON DUPLICATE KEY UPDATE telegram_url=VALUES(telegram_url), service_url=VALUES(service_url), updated_at=VALUES(updated_at)
  `).run(next.telegramUrl, next.serviceUrl, new Date().toISOString());
  return next;
}
