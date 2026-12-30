-- 汇率预告（生效日北京时间 00:00 自动切换）；station_id 为空表示全局默认汇率。
CREATE TABLE IF NOT EXISTS station_rate_schedules (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  station_id VARCHAR(128) NULL,
  rate VARCHAR(32) NOT NULL,
  effective_date VARCHAR(10) NOT NULL,
  note TEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  canceled_at VARCHAR(32),
  applied_at VARCHAR(32),
  KEY idx_rate_schedule_date (effective_date, station_id),
  CONSTRAINT fk_rate_schedules_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (effective_date REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 价格预告自动应用记录，避免已生效预告重复覆盖后续手动修改的报价。
CREATE TABLE IF NOT EXISTS station_quote_schedule_applications (
  schedule_id VARCHAR(128) NOT NULL PRIMARY KEY,
  applied_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_quote_schedule_applications FOREIGN KEY (schedule_id) REFERENCES station_quote_schedules(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
