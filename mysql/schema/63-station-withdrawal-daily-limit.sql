-- 每个号台可单独设置每日提现申请次数；未设置时沿用全局默认次数。
CREATE TABLE IF NOT EXISTS station_withdrawal_limits (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  daily_limit INT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_station_withdrawal_limits_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (daily_limit >= 1 AND daily_limit <= 99)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
