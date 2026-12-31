import "server-only";
import { getDatabase } from "./mysql";
import { open, seal } from "./field-vault.cjs";

export type SupplierCredentialProvider = "bykey" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "hotkey" | "oai" | "8088" | "xlink" | "lk999";

export type SupplierCredentials = { username: string; password: string };
export type SupplierCredentialsSummary = {
  configured: boolean;
  usernameMasked: string;
  updatedAt: string | null;
};

type CredentialsRow = { username_box: Buffer; password_box: Buffer; updated_at: string };

const usernameContext = (provider: SupplierCredentialProvider) =>
  JSON.stringify(["admin-supplier-credentials", provider, "username"]);
const passwordContext = (provider: SupplierCredentialProvider) =>
  JSON.stringify(["admin-supplier-credentials", provider, "password"]);

function checkProvider(provider: unknown): asserts provider is SupplierCredentialProvider {
  if (provider !== "bykey" && provider !== "119" && provider !== "g1" && provider !== "kangaroo" && provider !== "supper" && provider !== "tmd" && provider !== "nonoapi" && provider !== "hotkey" && provider !== "oai" && provider !== "8088" && provider !== "xlink" && provider !== "lk999") {
    throw new TypeError("Invalid supplier provider");
  }
}

function reveal(box: Buffer, context: string): string {
  const plain = open(box, context);
  try { return plain.toString("utf8"); }
  finally { plain.fill(0); }
}

export function normalizeSupplierCredentials(
  provider: SupplierCredentialProvider,
  username: unknown,
  password: unknown,
): SupplierCredentials {
  checkProvider(provider);
  const platformLabel = provider === "119" ? "119 平台"
    : provider === "g1" ? "G1 平台" : provider === "kangaroo" ? "袋鼠总供货商"
      : provider === "supper" ? "Supper 总供应商"
        : provider === "tmd" ? "TMD 总供应商"
          : provider === "nonoapi" ? "NonoAPI 总供应商"
            : provider === "hotkey" ? "Hotkey 总供应商"
              : provider === "oai" ? "OAI 总供应商" : provider === "8088" ? "8088 总供货商" : provider === "xlink" ? "Xlink 总供应商" : provider === "lk999" ? "lk999 总供应商" : "量序";
  const accountLabel = `${platformLabel}账号`;
  const passwordLabel = `${platformLabel}密码`;
  if (typeof username !== "string") throw new Error(`请填写有效的${accountLabel}。`);
  const cleanUsername = username.trim();
  if (!cleanUsername || cleanUsername.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(cleanUsername)) {
    throw new Error(`请填写有效的${accountLabel}。`);
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new Error(`请填写有效的${passwordLabel}。`);
  }
  return { username: cleanUsername, password };
}

async function readRow(provider: SupplierCredentialProvider): Promise<CredentialsRow | null> {
  return await getDatabase().prepare(
    "SELECT username_box, password_box, updated_at FROM admin_supplier_credentials WHERE provider = ?",
  ).get<CredentialsRow>(provider) ?? null;
}

function maskUsername(username: string): string {
  if (username.length <= 2) return `${username.slice(0, 1)}*`;
  return `${username.slice(0, 1)}${"*".repeat(Math.min(username.length - 2, 8))}${username.slice(-1)}`;
}

export async function getSupplierCredentialsSummary(provider: SupplierCredentialProvider): Promise<SupplierCredentialsSummary> {
  checkProvider(provider);
  const row = await readRow(provider);
  if (!row) return { configured: false, usernameMasked: "", updatedAt: null };
  const username = reveal(row.username_box, usernameContext(provider));
  return { configured: true, usernameMasked: maskUsername(username), updatedAt: row.updated_at };
}

export async function getSavedSupplierCredentials(provider: SupplierCredentialProvider): Promise<SupplierCredentials | null> {
  checkProvider(provider);
  const row = await readRow(provider);
  if (!row) return null;
  return {
    username: reveal(row.username_box, usernameContext(provider)),
    password: reveal(row.password_box, passwordContext(provider)),
  };
}

export async function saveSupplierCredentials(
  provider: SupplierCredentialProvider,
  username: unknown,
  password: unknown,
): Promise<SupplierCredentialsSummary> {
  const credentials = normalizeSupplierCredentials(provider, username, password);
  const now = new Date().toISOString();
  await getDatabase().prepare(`INSERT INTO admin_supplier_credentials
    (provider, username_box, password_box, updated_at) VALUES (?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE username_box=VALUES(username_box), password_box=VALUES(password_box),
      updated_at=VALUES(updated_at)`)
    .run(provider, seal(credentials.username, usernameContext(provider)),
      seal(credentials.password, passwordContext(provider)), now);
  if (provider === "g1") {
    await getDatabase().prepare(
      "UPDATE station_auto_provision SET next_run_ms = 0 WHERE provider = 'g1' AND enabled = 1",
    ).run();
  }
  if (provider === "kangaroo") {
    await getDatabase().prepare(
      "UPDATE station_kangaroo_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "supper") {
    await getDatabase().prepare(
      "UPDATE station_supper_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "tmd") {
    await getDatabase().prepare(
      "UPDATE station_tmd_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "nonoapi") {
    await getDatabase().prepare(
      "UPDATE station_nonoapi_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "bykey") {
    await getDatabase().prepare(
      "UPDATE station_bykey_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "hotkey") {
    await getDatabase().prepare(
      "UPDATE station_hotkey_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "8088") {
    await getDatabase().prepare(
      "UPDATE station_8088_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "xlink") {
    await getDatabase().prepare(
      "UPDATE station_xlink_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  if (provider === "lk999") {
    await getDatabase().prepare(
      "UPDATE station_lk999_auto_provision SET next_run_ms = 0 WHERE enabled = 1",
    ).run();
  }
  return { configured: true, usernameMasked: maskUsername(credentials.username), updatedAt: now };
}

export async function clearSupplierCredentials(provider: SupplierCredentialProvider): Promise<void> {
  checkProvider(provider);
  await getDatabase().prepare("DELETE FROM admin_supplier_credentials WHERE provider = ?").run(provider);
}
