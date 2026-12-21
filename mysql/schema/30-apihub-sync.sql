-- APIHub 下游账单定时同步的单行调度状态：下次同步时间与租约截止时间（毫秒时间戳）。
CREATE TABLE IF NOT EXISTS apihub_sync_state (
  id TINYINT NOT NULL PRIMARY KEY,
  next_sync_ms BIGINT NOT NULL DEFAULT 0,
  leased_until BIGINT NOT NULL DEFAULT 0,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
