CREATE TABLE IF NOT EXISTS binding_rejections (
  binding_id CHAR(36) NOT NULL PRIMARY KEY,
  reason VARCHAR(32) NOT NULL,
  FOREIGN KEY (binding_id) REFERENCES station_bindings(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS member_query_snapshots (
  id CHAR(36) NOT NULL PRIMARY KEY,
  member_id VARCHAR(128) NOT NULL,
  provider VARCHAR(16) NOT NULL,
  snapshot_box BLOB NOT NULL,
  fetched_at VARCHAR(32) NOT NULL,
  UNIQUE KEY snapshot_member_provider (member_id, provider),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
