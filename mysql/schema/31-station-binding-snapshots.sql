-- 每个已批准绑定账号最近一次 APIHub 后台定时同步的加密摘要，供账单页按号台读取。
CREATE TABLE IF NOT EXISTS station_binding_snapshots (
  binding_id CHAR(36) NOT NULL PRIMARY KEY,
  member_id VARCHAR(128) NOT NULL,
  station_id VARCHAR(128) NOT NULL,
  snapshot_box BLOB NOT NULL,
  fetched_at VARCHAR(32) NOT NULL,
  INDEX binding_snapshot_member (member_id),
  FOREIGN KEY (binding_id) REFERENCES station_bindings(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
