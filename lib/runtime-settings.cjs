'use strict';

// 独立运维脚本读取后台保存的 Telegram 配置。
const mysql = require('mysql2/promise');
const { connectionOptions } = require('./mysql-config.cjs');
const { open } = require('./field-vault.cjs');

const secretContext = 'runtime-settings:telegram-webhook-secret';

function decrypt(box, env) {
  if (box == null) return '';
  // field-vault 从进程读取密钥。显式传入的环境不能借用另一套进程配置解密。
  const settings = ['FIELD_ENCRYPTION_KEY', 'FIELD_ENCRYPTION_KEY_FILE', 'FIELD_PQ_KEY_FILE', 'FIELD_PQ_CAPSULE_FILE'];
  if (settings.some(name => env[name] !== process.env[name])) {
    throw new Error('Telegram field key configuration does not match the process');
  }
  const value = open(box, secretContext);
  try { return value.toString('utf8'); }
  finally { value.fill(0); }
}

async function readSettingsRow(env) {
  const connection = await mysql.createConnection(connectionOptions(env));
  try {
    const [rows] = await connection.execute(`SELECT telegram_public_url, telegram_bot_username,
      telegram_webhook_secret_box FROM runtime_settings WHERE id=1`);
    if (!Array.isArray(rows)) throw new Error('Invalid runtime settings result');
    return rows[0];
  } finally {
    await connection.end();
  }
}

async function readTelegramEnvironment(env = process.env) {
  // 是否查库只取决于 MySQL 配置；有密文时再由 field-vault 校验密钥来源。
  if ((!env.MYSQL_HOST && !env.MYSQL_SOCKET) || !env.MYSQL_DATABASE || !env.MYSQL_USER || !env.MYSQL_PASSWORD) {
    return env;
  }
  try {
    const row = await readSettingsRow(env);
    if (!row) return env;
    return {
      ...env,
      TELEGRAM_PUBLIC_URL: String(row.telegram_public_url ?? ''),
      TELEGRAM_BOT_USERNAME: String(row.telegram_bot_username ?? ''),
      TELEGRAM_WEBHOOK_SECRET: decrypt(row.telegram_webhook_secret_box, env),
    };
  } catch {
    // 驱动和文件系统错误可能带有连接信息或密钥文件路径。
    throw new Error('Failed to read or decrypt Telegram runtime settings');
  }
}

module.exports = { readTelegramEnvironment };
