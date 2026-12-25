import "server-only";

import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { normalizeFetchedIcon } from "./icon-image";
import { getDatabase } from "./mysql";

export type StationIconSource = "custom" | "auto";

export interface StationIconRecord {
  png: Buffer;
  version: string;
  source: StationIconSource;
  sourceUrl: string;
  published: boolean;
}

export interface FetchIconDeps {
  fetchImpl?: typeof fetch;
  lookupImpl?: (hostname: string) => Promise<string[]>;
}

const maxHtmlBytes = 256 * 1024;
const maxImageBytes = 1024 * 1024;
const maxRedirects = 3;
const requestTimeoutMs = 5000;
const backgroundCooldownMs = 30 * 60 * 1000;
const maxBackgroundConcurrent = 2;

const backgroundState = globalThis as typeof globalThis & {
  paofuStationIconCooldown?: Map<string, number>;
  paofuStationIconInFlight?: Set<string>;
};

export function stationIconUrl(stationId: string, version: string): string {
  return `/api/public/station-icons/${encodeURIComponent(stationId)}?v=${encodeURIComponent(version)}`;
}

function isPublicIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // Link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 168) ||
    (a === 192 && b === 88 && c === 99) || // 6to4 relay anycast
    (a === 198 && b >= 18 && b <= 19) || // Benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) // TEST-NET-3
  ) return false;
  return true;
}

function parseIpv6(raw: string): Uint8Array | null {
  const value = raw.toLowerCase();
  if (value.includes("%")) return null;
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const tokens = [...left, ...right];
  const dotted = tokens.findIndex(token => token.includes("."));
  if (dotted >= 0 && dotted !== tokens.length - 1) return null;

  const parseGroups = (groups: string[]): number[] | null => {
    const values: number[] = [];
    for (const group of groups) {
      if (group.includes(".")) {
        const parts = group.split(".").map(Number);
        if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        values.push((parts[0] << 8) | parts[1], (parts[2] << 8) | parts[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
        values.push(parseInt(group, 16));
      }
    }
    return values;
  };

  const leftValues = parseGroups(left);
  const rightValues = parseGroups(right);
  if (!leftValues || !rightValues) return null;
  const total = leftValues.length + rightValues.length;
  if (halves.length === 1 && total !== 8) return null;
  if (halves.length === 2 && total >= 8) return null;
  const groups = halves.length === 2
    ? [...leftValues, ...Array(8 - total).fill(0), ...rightValues]
    : leftValues;
  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    bytes[index * 2] = group >> 8;
    bytes[index * 2 + 1] = group & 0xff;
  });
  return bytes;
}

function allZero(bytes: Uint8Array, start: number, end: number): boolean {
  for (let index = start; index < end; index++) if (bytes[index] !== 0) return false;
  return true;
}

export function isPublicIp(raw: string): boolean {
  const ip = raw.trim().toLowerCase();
  const kind = isIP(ip);
  if (kind === 4) return isPublicIpv4(ip);
  if (kind !== 6) return false;
  const bytes = parseIpv6(ip);
  if (!bytes) return false;
  if (allZero(bytes, 0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isPublicIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`);
  }
  if (allZero(bytes, 0, 12)) return false; // Unspecified, loopback and deprecated IPv4-compatible space
  if ((bytes[0] & 0xfe) === 0xfc) return false; // fc00::/7 ULA
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return false; // fe80::/10 link-local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return false; // fec0::/10 site-local
  if (bytes[0] === 0xff) return false; // ff00::/8 multicast
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return false; // 2001:db8::/32
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && allZero(bytes, 4, 12)) return false; // 64:ff9b::/96
  return true;
}

function parseSafeHttpUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return null;
  }
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (isIP(bare) && !isPublicIp(bare)) return null;
  return url;
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const bare = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  if (isIP(bare)) return [bare];
  const records = await dnsLookup(bare, { all: true });
  return records.map(r => r.address);
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Buffer | null> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader && /^\d+$/.test(lengthHeader) && Number(lengthHeader) > maxBytes) {
    try { await response.body?.cancel(); } catch { /* ignore */ }
    return null;
  }
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    return buf.length <= maxBytes ? buf : null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function safeFetch(
  rawUrl: string,
  accept: string,
  maxBytes: number,
  deps: FetchIconDeps,
): Promise<{ url: string; contentType: string; bytes: Buffer } | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const lookupImpl = deps.lookupImpl ?? defaultLookup;
  let current = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = parseSafeHttpUrl(current);
    if (!parsed) return null;

    let ips: string[];
    try {
      ips = await lookupImpl(parsed.hostname);
    } catch {
      return null;
    }
    if (!ips.length || ips.some(ip => !isPublicIp(ip))) return null;

    let response: Response;
    try {
      response = await fetchImpl(parsed.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(requestTimeoutMs),
        headers: {
          "Accept": accept,
          "User-Agent": "Mozilla/5.0 (compatible; PaofuIconFetcher/1.0)",
        },
      });
    } catch {
      return null;
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      try { await response.body?.cancel(); } catch { /* ignore */ }
      if (!location) return null;
      try {
        current = new URL(location, parsed).toString();
      } catch {
        return null;
      }
      continue;
    }

    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* ignore */ }
      return null;
    }

    const bytes = await readBoundedBytes(response, maxBytes);
    if (!bytes?.length) return null;
    return {
      url: parsed.toString(),
      contentType: response.headers.get("content-type") ?? "",
      bytes,
    };
  }
  return null;
}

function decodeHtmlAttr(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .trim();
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const raw = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlAttr(raw);
  }
  return attrs;
}

function scoreIconLink(rel: string, type: string, sizes: string, href: string): number {
  let score = 0;
  if (rel.includes("apple-touch-icon")) score += 40;
  else if (rel.includes("icon")) score += 30;
  else if (rel.includes("mask-icon")) score += 15;

  if (/svg/i.test(type) || /\.svg(?:[?#]|$)/i.test(href)) score += 45;
  else if (/png/i.test(type) || /\.png(?:[?#]|$)/i.test(href)) score += 28;
  else if (/webp/i.test(type) || /\.webp(?:[?#]|$)/i.test(href)) score += 24;
  else if (/jpe?g/i.test(type) || /\.jpe?g(?:[?#]|$)/i.test(href)) score += 18;
  else if (/ico/i.test(type) || /\.ico(?:[?#]|$)/i.test(href)) score += 10;

  const sizeMatch = /(\d{2,4})x(\d{2,4})/i.exec(sizes);
  if (sizeMatch) {
    const dim = Math.min(Number(sizeMatch[1]), Number(sizeMatch[2]));
    if (dim >= 128 && dim <= 512) score += 25;
    else if (dim >= 64) score += 18;
    else if (dim >= 32) score += 10;
  }
  return score;
}

export function extractIconCandidates(html: string, pageUrl: string): string[] {
  const headSlice = html.slice(0, 96 * 1024);
  const found: { url: string; score: number }[] = [];
  const linkRe = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(headSlice)) !== null) {
    const attrs = parseAttributes(match[0]);
    const rel = (attrs.rel ?? "").toLowerCase();
    const href = attrs.href ?? "";
    if (!href || !rel) continue;
    const tokens = rel.split(/\s+/);
    const isIcon = tokens.includes("icon") ||
      tokens.includes("apple-touch-icon") ||
      tokens.includes("apple-touch-icon-precomposed") ||
      tokens.includes("fluid-icon") ||
      tokens.includes("mask-icon");
    if (!isIcon) continue;

    let resolved: string;
    if (href.startsWith("data:image/")) {
      resolved = href;
    } else {
      try {
        resolved = new URL(href, pageUrl).toString();
      } catch {
        continue;
      }
    }
    found.push({ url: resolved, score: scoreIconLink(rel, attrs.type ?? "", attrs.sizes ?? "", resolved) });
  }

  found.sort((a, b) => b.score - a.score);
  const origin = new URL(pageUrl).origin;
  const fallbacks = [
    `${origin}/apple-touch-icon.png`,
    `${origin}/favicon.svg`,
    `${origin}/favicon.png`,
    `${origin}/favicon.ico`,
  ];

  const unique: string[] = [];
  for (const item of [...found.map(f => f.url), ...fallbacks]) {
    if (!unique.includes(item)) unique.push(item);
  }
  return unique.slice(0, 8);
}

function decodeDataImageUrl(dataUrl: string): { bytes: Buffer; contentType: string } | null {
  const match = /^data:(image\/[a-z0-9.+-]+)(?:;charset=[^;,]+)?(;base64)?,([\s\S]+)$/i.exec(dataUrl);
  if (!match) return null;
  const contentType = match[1].toLowerCase();
  const isBase64 = Boolean(match[2]);
  const payload = match[3];
  if (payload.length > maxImageBytes * 2) return null;
  try {
    const bytes = isBase64
      ? Buffer.from(payload, "base64")
      : Buffer.from(decodeURIComponent(payload), "utf8");
    return bytes.length > 0 && bytes.length <= maxImageBytes ? { bytes, contentType } : null;
  } catch {
    return null;
  }
}

export async function fetchWebsiteIcon(websiteUrl: string, deps: FetchIconDeps = {}): Promise<Buffer | null> {
  const parsed = parseSafeHttpUrl(websiteUrl);
  if (!parsed) return null;

  let candidates: string[] = [
    `${parsed.origin}/apple-touch-icon.png`,
    `${parsed.origin}/favicon.svg`,
    `${parsed.origin}/favicon.png`,
    `${parsed.origin}/favicon.ico`,
  ];

  const page = await safeFetch(parsed.toString(), "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1", maxHtmlBytes, deps);
  if (page && /text\/html|application\/xhtml\+xml/i.test(page.contentType)) {
    candidates = extractIconCandidates(page.bytes.toString("utf8"), page.url);
  }

  for (const candidate of candidates) {
    try {
      if (candidate.startsWith("data:image/")) {
        const decoded = decodeDataImageUrl(candidate);
        if (!decoded) continue;
        return await normalizeFetchedIcon(decoded.bytes, decoded.contentType);
      }
      const fetched = await safeFetch(candidate, "image/*,*/*;q=0.5", maxImageBytes, deps);
      if (!fetched) continue;
      if (/text\/html/i.test(fetched.contentType)) continue;
      return await normalizeFetchedIcon(fetched.bytes, fetched.contentType);
    } catch {
      // Try next candidate.
    }
  }
  return null;
}

/** Fetch one explicit image URL (custom icon address) through the same SSRF-safe pipeline as website icons. */
export async function fetchIconUrl(rawUrl: string, deps: FetchIconDeps = {}): Promise<Buffer | null> {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return null;
  try {
    const fetched = await safeFetch(parsed.toString(), "image/*,image/svg+xml;q=0.9,*/*;q=0.1", maxImageBytes, deps);
    if (!fetched || /text\/html/i.test(fetched.contentType)) return null;
    return await normalizeFetchedIcon(fetched.bytes, fetched.contentType);
  } catch {
    return null;
  }
}

export async function readStationIcon(stationId: string): Promise<StationIconRecord | null> {
  if (typeof stationId !== "string" || !stationId.trim() || stationId.length > 128) return null;
  const row = await getDatabase().prepare(`
    SELECT i.png, i.version, i.source, i.source_url AS sourceUrl, s.publication_status AS publicationStatus
    FROM station_icons i
    INNER JOIN stations s ON s.id = i.station_id
    WHERE i.station_id = ?
  `).get<{
    png: Buffer;
    version: string;
    source: string;
    sourceUrl: string;
    publicationStatus: string;
  }>(stationId);
  if (!row) return null;
  return {
    png: Buffer.isBuffer(row.png) ? row.png : Buffer.from(row.png),
    version: String(row.version),
    source: row.source === "custom" ? "custom" : "auto",
    sourceUrl: String(row.sourceUrl ?? ""),
    published: row.publicationStatus === "published",
  };
}

export async function writeStationIcon(
  stationId: string,
  png: Buffer | null,
  source: StationIconSource,
  sourceUrl: string,
  actor?: string,
): Promise<string | null> {
  const db = getDatabase();
  const bytes = png === null ? null : Buffer.from(png);
  const version = bytes === null ? null : createHash("sha256").update(bytes).digest("hex");
  // Keep the source website for auto icons and the explicit image URL for custom-URL icons.
  const cleanSourceUrl = source === "auto" || source === "custom" ? sourceUrl.trim().slice(0, 500) : "";

  return db.transaction(async () => {
    const station = await db.prepare("SELECT id, name FROM stations WHERE id = ? FOR UPDATE")
      .get<{ id: string; name: string }>(stationId);
    if (!station) return null;

    const current = await db.prepare("SELECT version, source FROM station_icons WHERE station_id = ? FOR UPDATE")
      .get<{ version: string; source: string }>(stationId);

    const now = new Date().toISOString();
    if (bytes === null || version === null) {
      if (!current) return null;
      await db.prepare("DELETE FROM station_icons WHERE station_id = ?").run(stationId);
    } else if (current) {
      await db.prepare(`
        UPDATE station_icons SET png = ?, version = ?, source = ?, source_url = ?, updated_at = ?
        WHERE station_id = ?
      `).run(bytes, version, source, cleanSourceUrl, now, stationId);
    } else {
      await db.prepare(`
        INSERT INTO station_icons (station_id, png, version, source, source_url, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(stationId, bytes, version, source, cleanSourceUrl, now);
    }

    if (actor) {
      const action = version === null
        ? "恢复默认号台图标"
        : source === "custom" ? "更新自定义号台图标" : "自动抓取号台图标";
      const changes = {
        icon: {
          oldValue: current ? `${current.source}:${current.version.slice(0, 8)}` : null,
          newValue: version ? `${source}:${version.slice(0, 8)}` : null,
        },
      };
      await db.prepare(`
        INSERT INTO change_logs (station_id, station_name, \`action\`, actor, changes_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(station.id, station.name || "未命名号台", action, actor, JSON.stringify(changes), now);
    }

    return version ? stationIconUrl(stationId, version) : null;
  });
}

export async function syncStationAutoIcon(
  stationId: string,
  websiteUrl: string,
  options: { force?: boolean; actor?: string; deps?: FetchIconDeps } = {},
): Promise<{ status: "updated" | "kept" | "cleared" | "failed" | "skipped"; url: string | null }> {
  const cleanUrl = websiteUrl.trim();
  const db = getDatabase();
  const current = await db.prepare("SELECT version, source, source_url AS sourceUrl FROM station_icons WHERE station_id = ?")
    .get<{ version: string; source: string; sourceUrl: string }>(stationId);

  if (current?.source === "custom" && !options.force) {
    return { status: "kept", url: stationIconUrl(stationId, current.version) };
  }

  if (!cleanUrl) {
    if (current?.source === "auto" || (current && options.force)) {
      await writeStationIcon(stationId, null, "auto", "", options.actor);
      return { status: "cleared", url: null };
    }
    return { status: "skipped", url: current ? stationIconUrl(stationId, current.version) : null };
  }

  if (!options.force && current?.source === "auto" && current.sourceUrl === cleanUrl) {
    return { status: "kept", url: stationIconUrl(stationId, current.version) };
  }

  const png = await fetchWebsiteIcon(cleanUrl, options.deps);
  if (!png) {
    return { status: "failed", url: current ? stationIconUrl(stationId, current.version) : null };
  }

  // Re-check inside transaction so a concurrent custom upload is never clobbered by background auto-fetch.
  const version = createHash("sha256").update(png).digest("hex");
  const savedUrl = await db.transaction(async () => {
    const station = await db.prepare("SELECT id, name FROM stations WHERE id = ? FOR UPDATE")
      .get<{ id: string; name: string }>(stationId);
    if (!station) return null;
    const latest = await db.prepare("SELECT version, source FROM station_icons WHERE station_id = ? FOR UPDATE")
      .get<{ version: string; source: string }>(stationId);
    if (latest?.source === "custom" && !options.force) {
      return stationIconUrl(stationId, latest.version);
    }
    const now = new Date().toISOString();
    const storedSourceUrl = cleanUrl.slice(0, 500);
    if (latest) {
      await db.prepare(`
        UPDATE station_icons SET png = ?, version = ?, source = 'auto', source_url = ?, updated_at = ?
        WHERE station_id = ?
      `).run(png, version, storedSourceUrl, now, stationId);
    } else {
      await db.prepare(`
        INSERT INTO station_icons (station_id, png, version, source, source_url, updated_at)
        VALUES (?, ?, ?, 'auto', ?, ?)
      `).run(stationId, png, version, storedSourceUrl, now);
    }
    if (options.actor) {
      await db.prepare(`
        INSERT INTO change_logs (station_id, station_name, \`action\`, actor, changes_json, created_at)
        VALUES (?, ?, '自动抓取号台图标', ?, ?, ?)
      `).run(
        station.id,
        station.name || "未命名号台",
        options.actor,
        JSON.stringify({ icon: { oldValue: latest?.version.slice(0, 8) ?? null, newValue: `auto:${version.slice(0, 8)}` } }),
        now,
      );
    }
    return stationIconUrl(stationId, version);
  });

  return { status: savedUrl ? "updated" : "failed", url: savedUrl };
}

export async function copyStationIcon(fromStationId: string, toStationId: string): Promise<void> {
  const db = getDatabase();
  const row = await db.prepare("SELECT png, version, source, source_url AS sourceUrl FROM station_icons WHERE station_id = ?")
    .get<{ png: Buffer; version: string; source: string; sourceUrl: string }>(fromStationId);
  if (!row) return;
  await db.prepare(`
    INSERT INTO station_icons (station_id, png, version, source, source_url, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE png = VALUES(png), version = VALUES(version), source = VALUES(source),
      source_url = VALUES(source_url), updated_at = VALUES(updated_at)
  `).run(toStationId, row.png, row.version, row.source, row.sourceUrl, new Date().toISOString());
}

export function scheduleMissingStationIcons(
  stations: ReadonlyArray<{ id: string; websiteUrl: string; iconUrl?: string | null }>,
): void {
  if (process.env.NODE_ENV === "test" || process.env.PAOFU_DISABLE_AUTO_ICON_BG === "true") return;
  const cooldown = backgroundState.paofuStationIconCooldown ??= new Map();
  const inFlight = backgroundState.paofuStationIconInFlight ??= new Set();
  const now = Date.now();

  for (const station of stations) {
    if (inFlight.size >= maxBackgroundConcurrent) break;
    const url = station.websiteUrl.trim();
    if (!url || station.iconUrl) continue;
    const key = `${station.id}:${url}`;
    const lastTry = cooldown.get(key) ?? 0;
    if (now - lastTry < backgroundCooldownMs || inFlight.has(station.id)) continue;

    cooldown.set(key, now);
    inFlight.add(station.id);
    void syncStationAutoIcon(station.id, url)
      .catch(() => { /* Best-effort background fetch. */ })
      .finally(() => { inFlight.delete(station.id); });
  }
}
