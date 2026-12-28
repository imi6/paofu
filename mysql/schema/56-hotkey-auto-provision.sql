-- Hotkey 总供应商自动开号设置与后台任务租约；结构与 G1/APIHub/袋鼠/Supper/TMD/NonoAPI/量序自动开号保持一致。
CREATE TABLE IF NOT EXISTS station_hotkey_auto_provision (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  target_stock INT NOT NULL DEFAULT 0,
  username_prefix VARCHAR(16) NOT NULL DEFAULT 'hotkey',
  next_run_ms BIGINT NOT NULL DEFAULT 0,
  leased_until BIGINT NOT NULL DEFAULT 0,
  lease_token VARCHAR(64) NOT NULL DEFAULT '',
  last_status VARCHAR(24) NOT NULL DEFAULT '',
  last_error VARCHAR(48) NOT NULL DEFAULT '',
  last_run_at VARCHAR(32),
  last_created_at VARCHAR(32),
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_hotkey_auto_provision_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (enabled IN (0, 1)),
  CHECK (target_stock >= 0 AND target_stock <= 500),
  CHECK (username_prefix REGEXP '^[A-Za-z][A-Za-z0-9_-]{0,15}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 创建前先保存本次生成并即将创建的账号密码；若本地录入中断，下次任务会核对上游并补录入库存。
CREATE TABLE IF NOT EXISTS inventory_hotkey_auto_provision_jobs (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  station_id VARCHAR(128) NOT NULL,
  username_hash CHAR(64) NOT NULL UNIQUE,
  credential_box BLOB NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_hotkey_auto_provision_jobs_station (station_id, status),
  CONSTRAINT fk_hotkey_auto_provision_job_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (status IN ('pending'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
