import "server-only";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import type { ApiHubCookieJar } from "./apihub-guard-lock";

const cookieContext = "apihub-guard-cookie:cookie";
export const apiHubGuardCookieMaxLength = 512;
const cookiePattern = /^[A-Za-z0-9._~+/=-]+$/;

type CookieRow = { cookie_box: Buffer; updated_at: string };

export class ApiHubGuardCookieError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiHubGuardCookieError";
  }
}

/** Accepts the raw cookie value or a pasted `_ok3_=...` pair. */
export function normalizeApiHubGuardCookie(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiHubGuardCookieError("请粘贴有效的 APIHub 验证 Cookie（_ok3_）。");
  }
  const first = value.trim().split(";", 1)[0].trim();
  const normalized = first.startsWith("_ok3_=") ? first.slice("_ok3_=".length) : first;
  if (!normalized || normalized.length > apiHubGuardCookieMaxLength || !cookiePattern.test(normalized)) {
    throw new ApiHubGuardCookieError("请粘贴有效的 APIHub 验证 Cookie（_ok3_）。");
  }
  return normalized;
}

function decrypt(box: Buffer): string {
  const plain = open(box, cookieContext);
  try { return plain.toString("utf8"); }
  finally { plain.fill(0); }
}

async function readRow(): Promise<CookieRow | null> {
  return (await getDatabase().prepare(
    "SELECT cookie_box, updated_at FROM apihub_guard_cookie WHERE id = 1",
  ).get<CookieRow>()) ?? null;
}

export async function getApiHubGuardCookie(): Promise<string | null> {
  const row = await readRow();
  if (!row) return null;
  return normalizeApiHubGuardCookie(decrypt(row.cookie_box));
}

export async function getApiHubGuardCookieSummary(): Promise<{ configured: boolean; updatedAt: string | null }> {
  const row = await readRow();
  return { configured: Boolean(row), updatedAt: row ? String(row.updated_at) : null };
}

async function writeCookie(cookie: string): Promise<void> {
  const db = getDatabase();
  await db.prepare(`INSERT INTO apihub_guard_cookie (id, cookie_box, updated_at)
    VALUES (1, ?, ?)
    ON DUPLICATE KEY UPDATE cookie_box=VALUES(cookie_box), updated_at=VALUES(updated_at)`)
    .run(seal(cookie, cookieContext), new Date().toISOString());
}

export async function saveApiHubGuardCookie(input: { cookie: string; clear: boolean }): Promise<void> {
  const db = getDatabase();
  if (input.clear) {
    await db.prepare("DELETE FROM apihub_guard_cookie WHERE id = 1").run();
    return;
  }
  if (!input.cookie.trim()) {
    if (await db.prepare("SELECT 1 AS found FROM apihub_guard_cookie WHERE id = 1").get()) return;
    throw new ApiHubGuardCookieError("请粘贴有效的 APIHub 验证 Cookie（_ok3_）。");
  }
  await writeCookie(normalizeApiHubGuardCookie(input.cookie));
}

export async function rotateApiHubGuardCookie(value: string): Promise<void> {
  await writeCookie(normalizeApiHubGuardCookie(value));
}

export const apiHubGuardCookieJar: ApiHubCookieJar = {
  read: getApiHubGuardCookie,
  write: rotateApiHubGuardCookie,
};
