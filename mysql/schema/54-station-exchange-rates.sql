-- 号台级参考汇率（元 / USDT）。未配置的号台使用 market_settings.reference_rate 全局默认汇率。
CREATE TABLE IF NOT EXISTS station_exchange_rates (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  rate VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  updated_by VARCHAR(128) NOT NULL,
  FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
