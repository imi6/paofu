-- 号台级站内提现开关。没有记录时默认开启，兼容既有号台。
CREATE TABLE IF NOT EXISTS station_withdrawal_settings (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_station_withdrawal_settings_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (enabled IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
