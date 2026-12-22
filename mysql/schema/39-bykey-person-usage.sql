-- 量序云按人统计近 30 天快照（Antigravity 等产品），由定时同步任务整体原子刷新。
-- usd / cny 保留上游原始十进制字符串，避免浮点精度丢失。
CREATE TABLE IF NOT EXISTS bykey_person_usage (
  product VARCHAR(40) NOT NULL,
  username VARCHAR(128) NOT NULL,
  name VARCHAR(128) NOT NULL,
  team VARCHAR(128) NOT NULL,
  ui_role VARCHAR(32) NOT NULL,
  accounts BIGINT NOT NULL DEFAULT 0,
  requests BIGINT NOT NULL DEFAULT 0,
  tokens BIGINT NOT NULL DEFAULT 0,
  usd VARCHAR(64) NOT NULL,
  cny VARCHAR(64) NOT NULL,
  has_data TINYINT NOT NULL DEFAULT 0,
  from_date VARCHAR(10) NOT NULL,
  to_date VARCHAR(10) NOT NULL,
  fetched_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (product, username),
  KEY idx_bykey_person_usage_fetched (product, fetched_at),
  CHECK (accounts >= 0 AND requests >= 0 AND tokens >= 0),
  CHECK (has_data IN (0, 1)),
  CHECK (from_date <= to_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
