-- 每个总供应商账号保留最近一次查询结果，切换总供应商账号后仍可回看之前账号的下游数据。
CREATE TABLE IF NOT EXISTS admin_supplier_account_snapshots (
  account_hash CHAR(64) NOT NULL PRIMARY KEY,
  provider VARCHAR(16) NOT NULL,
  username_box BLOB NOT NULL,
  snapshot_box BLOB NOT NULL,
  fetched_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_admin_supplier_accounts_provider (provider, fetched_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- APIHub 每个总供应商账号对应的完整下游供应商目录。
CREATE TABLE IF NOT EXISTS apihub_supplier_accounts (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  master_hash CHAR(64) NOT NULL,
  account_hash CHAR(64) NOT NULL,
  username_box BLOB NOT NULL,
  summary_box BLOB NOT NULL,
  fetched_at VARCHAR(32) NOT NULL,
  UNIQUE KEY idx_apihub_supplier_accounts_master (master_hash, account_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 量序云每个总供应商账号对应的按人用量快照。
CREATE TABLE IF NOT EXISTS bykey_person_usage_accounts (
  master_hash CHAR(64) NOT NULL,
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
  PRIMARY KEY (master_hash, product, username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
