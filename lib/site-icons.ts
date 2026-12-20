import "server-only";

import { createHash } from "node:crypto";
import { DataValidationError, getDatabase, VersionConflictError } from "./db";
import { iconUrl, isIconKey, type IconKey, type IconMap } from "./icon-catalog";

export async function getIconMap(): Promise<IconMap> {
  const rows = await getDatabase().prepare("SELECT icon_key, version FROM site_icons")
    .all<{ icon_key: string; version: string }>();
  const icons: IconMap = {};
  for (const { icon_key: key, version } of rows) {
    if (isIconKey(key)) icons[key] = iconUrl(key, version);
  }
  return icons;
}

export async function readSiteIcon(key: IconKey): Promise<{ png: Buffer; version: string } | null> {
  if (!isIconKey(key)) return null;
  const row = await getDatabase().prepare("SELECT png, version FROM site_icons WHERE icon_key = ?")
    .get<{ png: Buffer; version: string }>(key);
  return row ?? null;
}

export async function writeSiteIcon(
  key: IconKey,
  png: Buffer | null,
  expectedUrl: string,
  actor: string,
): Promise<string | null> {
  if (!isIconKey(key)) throw new DataValidationError("无效的站点图标槽位。");
  const bytes = png === null ? null : Buffer.from(png);
  const version = bytes === null ? null : createHash("sha256").update(bytes).digest("hex");
  const db = getDatabase();
  return db.transaction(async () => {
    const current = await db.prepare("SELECT version FROM site_icons WHERE icon_key = ? FOR UPDATE")
      .get<{ version: string }>(key);
    const currentUrl = current ? iconUrl(key, current.version) : "";
    if (currentUrl !== expectedUrl) throw new VersionConflictError();
    if ((current?.version ?? null) === version) return currentUrl || null;

    const now = new Date().toISOString();
    if (current) {
      const result = bytes === null
        ? await db.prepare("DELETE FROM site_icons WHERE icon_key = ? AND version = ?").run(key, current.version)
        : await db.prepare(`
            UPDATE site_icons SET png = ?, version = ?, updated_at = ? WHERE icon_key = ? AND version = ?
          `).run(bytes, version, now, key, current.version);
      if (result.changes !== 1) throw new VersionConflictError();
    } else {
      // READ COMMITTED 下空槽位没有行锁，由主键裁决并发首次写入。
      try {
        await db.prepare("INSERT INTO site_icons (icon_key, png, version, updated_at) VALUES (?, ?, ?, ?)")
          .run(key, bytes, version, now);
      } catch (error) {
        if ((error as { code?: string } | null)?.code === "ER_DUP_ENTRY") throw new VersionConflictError();
        throw error;
      }
    }

    const changes = { [key]: { oldValue: current?.version ?? null, newValue: version } };
    await db.prepare(`
      INSERT INTO change_logs (station_id, station_name, \`action\`, actor, changes_json, created_at)
      VALUES (NULL, '站点图标', ?, ?, ?, ?)
    `).run(version === null ? "恢复默认图标" : "更新站点图标", actor, JSON.stringify(changes), now);
    return version === null ? null : iconUrl(key, version);
  });
}
