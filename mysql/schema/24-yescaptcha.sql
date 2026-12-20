-- Encrypted YesCaptcha settings used by the read-only Liangxu (agy.bykey.ai) query.
CREATE TABLE IF NOT EXISTS yescaptcha_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  api_node VARCHAR(16) NOT NULL DEFAULT 'intl',
  client_key_box VARBINARY(2048) NOT NULL,
  proxy_box VARBINARY(2048) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
