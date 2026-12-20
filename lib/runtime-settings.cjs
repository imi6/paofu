'use strict';

// 独立运维脚本读取后台保存的 Telegram 配置。
const mysql = require('mysql2/promise');
const { connectionOptions } = require('./mysql-config.cjs');
const { open } = require('./field-vault.cjs');

const secretContext = 'runtime-settings:telegram-webhook-secret';

function decrypt(box) {
  if (!box) return '';
  const value = open(box, secretContext);
  try { return value.toString('utf8'); }
  finally { value.fill(0); }
}

async function readTelegramEnvironment(env = process.env) {
  // 测试和离线调用可以只传环境变量。正式部署优先读取后台记录。
  if (!env.MYSQL_HOST || !env.MYSQL_DATABASE || !env.MYSQL_USER || !env.MYSQL_PASSWORD || !env.FIELD_ENCRYPTION_KEY) {
    return env;
  }
  let connection;
  try {
    connection = await mysql.createConnection(connectionOptions(env));
    const [rows] = await connection.execute(`SELECT telegram_public_url, telegram_bot_username,
      telegram_webhook_secret_box FROM runtime_settings WHERE id=1`);
    if (!Array.isArray(rows) || rows.length === 0) return env;
    const row = rows[0];
    return {
      ...env,
      TELEGRAM_PUBLIC_URL: String(row.telegram_public_url ?? ''),
      TELEGRAM_BOT_USERNAME: String(row.telegram_bot_username ?? ''),
      TELEGRAM_WEBHOOK_SECRET: decrypt(row.telegram_webhook_secret_box),
    };
  } finally {
    await connection?.end();
  }
}

module.exports = { readTelegramEnvironment };
