-- Per-station icons (custom uploaded or auto-fetched from website favicon).
CREATE TABLE IF NOT EXISTS station_icons (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  png MEDIUMBLOB NOT NULL,
  version CHAR(64) NOT NULL,
  source VARCHAR(16) NOT NULL,
  source_url TEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (source IN ('custom', 'auto')),
  CHECK (version REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT fk_station_icons_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
