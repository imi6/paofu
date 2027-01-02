-- 号台结算周期：d0 为 D+0（当日结算），t1 为 T+1（次日结算）；未配置的号台按 d0 处理。
CREATE TABLE IF NOT EXISTS station_settlement_cycles (
  station_id CHAR(36) NOT NULL PRIMARY KEY,
  cycle VARCHAR(8) NOT NULL,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
