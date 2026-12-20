-- Per-station search aliases (comma separated keywords) for the public catalog search.
CREATE TABLE IF NOT EXISTS station_aliases (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  aliases_json TEXT NOT NULL,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_aliases_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (revision > 0)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
