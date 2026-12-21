import "server-only";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import {
  validateYesCaptchaClientKey, validateYesCaptchaNode, validateYesCaptchaProxy,
  YesCaptchaConfigError, type YesCaptchaConfig, type YesCaptchaNode,
} from "./yescaptcha-config";

const clientKeyContext = "yescaptcha-settings:client-key";
const proxyContext = "yescaptcha-settings:proxy";

type SettingsRow = {
  api_node: string;
  client_key_box: Buffer;
  proxy_box: Buffer;
};

function decrypt(box: Buffer, context: string): string {
  const plain = open(box, context);
  try { return plain.toString("utf8"); }
  finally { plain.fill(0); }
}

async function readSettings() {
  return await getDatabase().prepare(
    "SELECT api_node, client_key_box, proxy_box FROM yescaptcha_settings WHERE id = 1",
  ).get<SettingsRow>() ?? null;
}

export async function getYesCaptchaConfig(): Promise<YesCaptchaConfig | null> {
  const row = await readSettings();
  if (!row) return null;
  try {
    return {
      clientKey: validateYesCaptchaClientKey(decrypt(row.client_key_box, clientKeyContext)),
      proxy: validateYesCaptchaProxy(decrypt(row.proxy_box, proxyContext)),
      node: validateYesCaptchaNode(row.api_node),
    };
  } catch (error) {
    if (error instanceof YesCaptchaConfigError) throw error;
    throw new Error("YesCaptcha settings unavailable");
  }
}

export async function getYesCaptchaSettingsForm(): Promise<{ configured: boolean; node: YesCaptchaNode }> {
  const row = await readSettings();
  if (!row) return { configured: false, node: "intl" };
  let node: YesCaptchaNode = "intl";
  try { node = validateYesCaptchaNode(row.api_node); } catch { /* Fall back to the international node label. */ }
  return { configured: true, node };
}

export async function saveYesCaptchaSettings(input: {
  clientKey: string;
  proxy?: string;
  node: string;
  clear: boolean;
}): Promise<void> {
  const db = getDatabase();
  if (input.clear) {
    await db.prepare("DELETE FROM yescaptcha_settings WHERE id = 1").run();
    return;
  }
  const previous = await readSettings();
  const previousKey = previous ? decrypt(previous.client_key_box, clientKeyContext) : "";
  const previousProxy = previous ? decrypt(previous.proxy_box, proxyContext) : "";
  const clientKey = validateYesCaptchaClientKey(input.clientKey.trim() || previousKey);
  const proxy = validateYesCaptchaProxy(input.proxy?.trim() || previousProxy);
  const node = validateYesCaptchaNode(input.node);
  const keyBox = seal(clientKey, clientKeyContext);
  const proxyBox = seal(proxy, proxyContext);
  const now = new Date().toISOString();
  await db.transaction(async () => {
    await db.prepare(`
      INSERT INTO yescaptcha_settings (id, api_node, client_key_box, proxy_box, updated_at)
      VALUES (1, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE api_node=VALUES(api_node), client_key_box=VALUES(client_key_box),
        proxy_box=VALUES(proxy_box), updated_at=VALUES(updated_at)
    `).run(node, keyBox, proxyBox, now);
  });
}
