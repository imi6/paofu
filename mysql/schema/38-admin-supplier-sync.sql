-- 后台供应商账号（量序云 / 119 平台）的加密凭据、定时查询状态和最近一次查询结果。
CREATE TABLE IF NOT EXISTS admin_supplier_credentials (
  provider VARCHAR(16) NOT NULL PRIMARY KEY,
  username_box VARBINARY(2048) NOT NULL,
  password_box VARBINARY(2048) NOT NULL,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE IF NOT EXISTS admin_supplier_sync_state (
  provider VARCHAR(16) NOT NULL PRIMARY KEY,
  next_sync_ms BIGINT NOT NULL DEFAULT 0,
  leased_until BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE IF NOT EXISTS admin_supplier_snapshots (
  provider VARCHAR(16) NOT NULL PRIMARY KEY,
  snapshot_box BLOB NOT NULL,
  fetched_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
