import "server-only";
import { dayAt } from "./usage-math";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { readTelegramConfig } from "./telegram-config.cjs";

const telegramSecretContext = "runtime-settings:telegram-webhook-secret";
const telegramNotifyContext = "runtime-settings:telegram-notify-token";
const agentDataTokenContext = "runtime-settings:agentdata-supplier-token";
const tokenPattern = /^[A-Za-z0-9._~+/-]+=*$/;
const notifyTokenPattern = /^[1-9]\d{0,15}:[A-Za-z0-9_-]{20,128}$/;
const forbiddenKeys = new Set(["__proto__", "prototype", "constructor"]);

type RuntimeRow = {
  telegram_public_url: string;
  telegram_bot_username: string;
  telegram_webhook_secret_box: Buffer | null;
  telegram_notify_token_box: Buffer | null;
  agentdata_supplier_token_box: Buffer | null;
  agentdata_usage_field: string;
  agentdata_usage_timezone: string;
  agentdata_usage_unit: string;
};

export type RuntimeSettings = {
  telegramPublicUrl: string;
  telegramBotUsername: string;
  telegramWebhookSecret: string;
  telegramNotifyToken: string;
  agentdataSupplierToken: string;
  agentdataUsageField: string;
  agentdataUsageTimezone: string;
  agentdataUsageUnit: string;
};

export type RuntimeSettingsSummary = {
  telegramConfigured: boolean;
  telegramNotifyConfigured: boolean;
  agentdataConfigured: boolean;
};

export type RuntimeSettingsForm = {
  telegramPublicUrl: string;
  telegramBotUsername: string;
  agentdataUsageField: string;
  agentdataUsageTimezone: string;
  agentdataUsageUnit: string;
  telegramWebhookSecretConfigured: boolean;
  telegramNotifyConfigured: boolean;
  agentdataSupplierConfigured: boolean;
};

export type TelegramRuntimeConfig = {
  username: string;
  secret: string;
  origin: string;
  webhookUrl: string;
  notifyToken: string | null;
};

// 会员登录、绑定和 MFA 只需要机器人账号与回调密钥。
// 公网地址仅用于 webhook 和通知，不应阻断这些已有的账号功能。
export type TelegramAccountConfig = {
  username: string;
  secret: string;
};

export type AgentDataRuntimeConfig = {
  token: string;
  field: string;
  timeZone: string;
  unitText: string;
};

export class RuntimeSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuntimeSettingsValidationError";
  }
}

function decrypt(box: Buffer | null, context: string): string {
  if (!box) return "";
  const value = open(box, context);
  try { return value.toString("utf8"); }
  finally { value.fill(0); }
}

function environmentSettings(): RuntimeSettings {
  return {
    telegramPublicUrl: process.env.TELEGRAM_PUBLIC_URL?.trim() ?? "",
    telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME?.trim() ?? "",
    telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
    telegramNotifyToken: process.env.TELEGRAM_NOTIFY_TOKEN?.trim() ?? "",
    agentdataSupplierToken: process.env.AGENTDATA_SUPPLIER_TOKEN?.trim() ?? "",
    agentdataUsageField: process.env.AGENTDATA_USAGE_FIELD?.trim() ?? "",
    agentdataUsageTimezone: process.env.AGENTDATA_USAGE_TIMEZONE?.trim() ?? "",
    agentdataUsageUnit: process.env.AGENTDATA_USAGE_UNIT?.trim() ?? "",
  };
}

async function readRow(lock = false): Promise<RuntimeRow | null> {
  return (await getDatabase().prepare(`SELECT telegram_public_url, telegram_bot_username,
    telegram_webhook_secret_box, telegram_notify_token_box, agentdata_supplier_token_box,
    agentdata_usage_field, agentdata_usage_timezone, agentdata_usage_unit
    FROM runtime_settings WHERE id=1${lock ? " FOR UPDATE" : ""}`).get<RuntimeRow>()) ?? null;
}

export async function getRuntimeSettings(): Promise<RuntimeSettings> {
  const row = await readRow();
  if (!row) return environmentSettings();
  return {
    telegramPublicUrl: String(row.telegram_public_url),
    telegramBotUsername: String(row.telegram_bot_username),
    telegramWebhookSecret: decrypt(row.telegram_webhook_secret_box, telegramSecretContext),
    telegramNotifyToken: decrypt(row.telegram_notify_token_box, telegramNotifyContext),
    agentdataSupplierToken: decrypt(row.agentdata_supplier_token_box, agentDataTokenContext),
    agentdataUsageField: String(row.agentdata_usage_field),
    agentdataUsageTimezone: String(row.agentdata_usage_timezone),
    agentdataUsageUnit: String(row.agentdata_usage_unit),
  };
}

function agentDataConfig(settings: RuntimeSettings): AgentDataRuntimeConfig | null {
  const token = settings.agentdataSupplierToken.trim();
  const field = settings.agentdataUsageField.trim();
  const timeZone = settings.agentdataUsageTimezone.trim();
  const unitText = settings.agentdataUsageUnit.trim();
  if (!token || !tokenPattern.test(token) || !field || field.length > 255 ||
      field.split(".").some(key => !/^[A-Za-z0-9_-]+$/.test(key) || forbiddenKeys.has(key)) ||
      !unitText || unitText.length > 40 || /\p{Cc}/u.test(unitText) || !timeZone || timeZone.length > 64) return null;
  try { dayAt(0, timeZone); } catch { return null; }
  return { token, field, timeZone, unitText };
}

export async function getAgentDataRuntimeConfig(): Promise<AgentDataRuntimeConfig | null> {
  return agentDataConfig(await getRuntimeSettings());
}

export async function getTelegramRuntimeConfig(): Promise<TelegramRuntimeConfig | null> {
  const settings = await getRuntimeSettings();
  const parsed = readTelegramConfig({
    ...process.env,
    TELEGRAM_PUBLIC_URL: settings.telegramPublicUrl,
    TELEGRAM_BOT_USERNAME: settings.telegramBotUsername,
    TELEGRAM_WEBHOOK_SECRET: settings.telegramWebhookSecret,
  });
  const notifyToken = notifyTokenPattern.test(settings.telegramNotifyToken.trim())
    ? settings.telegramNotifyToken.trim() : null;
  if (!parsed.username || !parsed.secret || !parsed.origin) return null;
  return {
    username: parsed.username,
    secret: parsed.secret,
    origin: parsed.origin,
    webhookUrl: parsed.webhookUrl ?? `${parsed.origin}/api/telegram/webhook`,
    notifyToken,
  };
}

export async function getTelegramAccountConfig(): Promise<TelegramAccountConfig | null> {
  const settings = await getRuntimeSettings();
  const parsed = readTelegramConfig({
    ...process.env,
    TELEGRAM_PUBLIC_URL: settings.telegramPublicUrl,
    TELEGRAM_BOT_USERNAME: settings.telegramBotUsername,
    TELEGRAM_WEBHOOK_SECRET: settings.telegramWebhookSecret,
  });
  if (!parsed.username || !parsed.secret) return null;
  return { username: parsed.username, secret: parsed.secret };
}

export async function getRuntimeSettingsSummary(): Promise<RuntimeSettingsSummary> {
  const settings = await getRuntimeSettings();
  const telegram = readTelegramConfig({
    ...process.env,
    TELEGRAM_PUBLIC_URL: settings.telegramPublicUrl,
    TELEGRAM_BOT_USERNAME: settings.telegramBotUsername,
    TELEGRAM_WEBHOOK_SECRET: settings.telegramWebhookSecret,
  });
  return {
    telegramConfigured: Boolean(telegram.username && telegram.secret && telegram.origin),
    telegramNotifyConfigured: Boolean(telegram.username && telegram.secret && telegram.origin &&
      notifyTokenPattern.test(settings.telegramNotifyToken.trim())),
    agentdataConfigured: Boolean(agentDataConfig(settings)),
  };
}

export async function getRuntimeSettingsForm(): Promise<RuntimeSettingsForm> {
  const settings = await getRuntimeSettings();
  return {
    telegramPublicUrl: settings.telegramPublicUrl,
    telegramBotUsername: settings.telegramBotUsername,
    agentdataUsageField: settings.agentdataUsageField,
    agentdataUsageTimezone: settings.agentdataUsageTimezone,
    agentdataUsageUnit: settings.agentdataUsageUnit,
    telegramWebhookSecretConfigured: Boolean(settings.telegramWebhookSecret),
    telegramNotifyConfigured: Boolean(settings.telegramNotifyToken),
    agentdataSupplierConfigured: Boolean(settings.agentdataSupplierToken),
  };
}

function validateInput(input: RuntimeSettings) {
  // 回调密钥为空时允许保留公网地址和机器人用户名，便于关闭 Telegram 后续再启用。
  if (input.telegramWebhookSecret) {
    const telegram = readTelegramConfig({
      ...process.env,
      TELEGRAM_PUBLIC_URL: input.telegramPublicUrl,
      TELEGRAM_BOT_USERNAME: input.telegramBotUsername,
      TELEGRAM_WEBHOOK_SECRET: input.telegramWebhookSecret,
    });
    if (!telegram.username || !telegram.secret || !telegram.origin) {
      throw new RuntimeSettingsValidationError("Telegram 公网地址、机器人用户名和回调密钥必须全部正确填写。");
    }
  }
  if (input.telegramNotifyToken && !notifyTokenPattern.test(input.telegramNotifyToken)) {
    throw new RuntimeSettingsValidationError("Telegram 通知令牌格式无效。");
  }
  // Token 为空时允许保留字段映射，清除 Token 后同步会立即停止。
  if (input.agentdataSupplierToken && !agentDataConfig(input)) {
    throw new RuntimeSettingsValidationError("AgentData 令牌、字段路径、时区和单位必须全部正确填写。");
  }
}

export async function saveRuntimeSettings(input: {
  telegramPublicUrl: string;
  telegramBotUsername: string;
  telegramWebhookSecret: string;
  telegramNotifyToken: string;
  agentdataSupplierToken: string;
  agentdataUsageField: string;
  agentdataUsageTimezone: string;
  agentdataUsageUnit: string;
  clearTelegramWebhookSecret: boolean;
  clearTelegramNotifyToken: boolean;
  clearAgentdataSupplierToken: boolean;
}): Promise<void> {
  const next: RuntimeSettings = {
    telegramPublicUrl: input.telegramPublicUrl.trim(),
    telegramBotUsername: input.telegramBotUsername.trim(),
    telegramWebhookSecret: input.telegramWebhookSecret.trim(),
    telegramNotifyToken: input.telegramNotifyToken.trim(),
    agentdataSupplierToken: input.agentdataSupplierToken.trim(),
    agentdataUsageField: input.agentdataUsageField.trim(),
    agentdataUsageTimezone: input.agentdataUsageTimezone.trim(),
    agentdataUsageUnit: input.agentdataUsageUnit.trim(),
  };
  const previous = await getRuntimeSettings();
  const webhookSecret = input.clearTelegramWebhookSecret ? "" : next.telegramWebhookSecret || previous.telegramWebhookSecret;
  const notifyToken = input.clearTelegramNotifyToken ? "" : next.telegramNotifyToken || previous.telegramNotifyToken;
  const supplierToken = input.clearAgentdataSupplierToken ? "" : next.agentdataSupplierToken || previous.agentdataSupplierToken;
  const merged: RuntimeSettings = { ...next,
    telegramWebhookSecret: webhookSecret,
    telegramNotifyToken: notifyToken,
    agentdataSupplierToken: supplierToken,
  };
  validateInput(merged);
  const db = getDatabase();
  await db.transaction(async () => {
    await db.prepare(`INSERT INTO runtime_settings (id, updated_at) VALUES (1, ?)
      ON DUPLICATE KEY UPDATE id=id`).run(new Date().toISOString());
    const row = await readRow(true);
    if (!row) throw new Error("Runtime settings unavailable");
    await db.prepare(`UPDATE runtime_settings SET telegram_public_url=?, telegram_bot_username=?,
      telegram_webhook_secret_box=?, telegram_notify_token_box=?, agentdata_supplier_token_box=?,
      agentdata_usage_field=?, agentdata_usage_timezone=?, agentdata_usage_unit=?, updated_at=? WHERE id=1`)
      .run(next.telegramPublicUrl, next.telegramBotUsername,
        webhookSecret ? seal(webhookSecret, telegramSecretContext) : null,
        notifyToken ? seal(notifyToken, telegramNotifyContext) : null,
        supplierToken ? seal(supplierToken, agentDataTokenContext) : null,
        next.agentdataUsageField, next.agentdataUsageTimezone, next.agentdataUsageUnit,
        new Date().toISOString());
  });
}


