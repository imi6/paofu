import "server-only";
import { getDatabase } from "./mysql";
import { open, seal } from "./field-vault.cjs";

const usernameContext = "admin-apihub-credentials:username";
const passwordContext = "admin-apihub-credentials:password";

type CredentialsRow = { username_box: Buffer; password_box: Buffer };
export type ApiHubCredentials = { username: string; password: string };
export type ApiHubCredentialsSummary = { configured: boolean; usernameMasked: string };

function reveal(box: Buffer, context: string): string {
  const plain = open(box, context);
  try { return plain.toString("utf8"); }
  finally { plain.fill(0); }
}

function normalize(username: unknown, password: unknown): ApiHubCredentials {
  if (typeof username !== "string") throw new Error("请填写有效的 APIHub 账号。");
  const cleanUsername = username.trim();
  if (!cleanUsername || cleanUsername.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(cleanUsername)) {
    throw new Error("请填写有效的 APIHub 账号。");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new Error("请填写有效的 APIHub 密码。");
  }
  return { username: cleanUsername, password };
}

async function readRow(): Promise<CredentialsRow | null> {
  return await getDatabase().prepare(
    "SELECT username_box, password_box FROM admin_apihub_credentials WHERE id = 1",
  ).get<CredentialsRow>() ?? null;
}

function maskUsername(username: string): string {
  if (username.length <= 2) return `${username.slice(0, 1)}*`;
  return `${username.slice(0, 1)}${"*".repeat(Math.min(username.length - 2, 8))}${username.slice(-1)}`;
}

export async function getApiHubCredentialsSummary(): Promise<ApiHubCredentialsSummary> {
  const row = await readRow();
  if (!row) return { configured: false, usernameMasked: "" };
  const username = reveal(row.username_box, usernameContext);
  return { configured: true, usernameMasked: maskUsername(username) };
}

export async function getSavedApiHubCredentials(): Promise<ApiHubCredentials | null> {
  const row = await readRow();
  if (!row) return null;
  return {
    username: reveal(row.username_box, usernameContext),
    password: reveal(row.password_box, passwordContext),
  };
}

export async function saveApiHubCredentials(username: unknown, password: unknown): Promise<ApiHubCredentialsSummary> {
  const credentials = normalize(username, password);
  const db = getDatabase();
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO admin_apihub_credentials (id, username_box, password_box, updated_at)
    VALUES (1, ?, ?, ?) ON DUPLICATE KEY UPDATE username_box=VALUES(username_box),
      password_box=VALUES(password_box), updated_at=VALUES(updated_at)`)
    .run(seal(credentials.username, usernameContext), seal(credentials.password, passwordContext), now);
  await db.prepare(
    "UPDATE station_apihub_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
  ).run().catch(() => undefined);
  return { configured: true, usernameMasked: maskUsername(credentials.username) };
}

export async function clearApiHubCredentials(): Promise<void> {
  await getDatabase().prepare("DELETE FROM admin_apihub_credentials WHERE id = 1").run();
}
