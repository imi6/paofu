CREATE TABLE IF NOT EXISTS runtime_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  telegram_public_url VARCHAR(500) NOT NULL DEFAULT '',
  telegram_bot_username VARCHAR(128) NOT NULL DEFAULT '',
  telegram_webhook_secret_box VARBINARY(2048),
  telegram_notify_token_box VARBINARY(2048),
  agentdata_supplier_token_box VARBINARY(2048),
  agentdata_usage_field VARCHAR(255) NOT NULL DEFAULT '',
  agentdata_usage_timezone VARCHAR(80) NOT NULL DEFAULT '',
  agentdata_usage_unit VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
