-- 每个供应商账号的后台自动同步间隔（秒），留空使用默认值。
CREATE TABLE IF NOT EXISTS supplier_sync_intervals (
  provider VARCHAR(32) NOT NULL PRIMARY KEY,
  interval_seconds INT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  updated_by VARCHAR(128) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
