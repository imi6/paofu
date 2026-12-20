-- Scheduled (next-day) quotes. One row per station/label/unit effective date.
CREATE TABLE IF NOT EXISTS station_quote_schedules (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  station_id VARCHAR(128) NOT NULL,
  label VARCHAR(40) NOT NULL DEFAULT '',
  unit_text VARCHAR(40) NOT NULL DEFAULT '',
  amount VARCHAR(24) NOT NULL,
  effective_date VARCHAR(10) NOT NULL,
  note TEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  canceled_at VARCHAR(32),
  KEY idx_schedule_date (effective_date, station_id, label),
  KEY idx_schedule_station (station_id, effective_date DESC, id DESC),
  CONSTRAINT fk_schedules_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (effective_date REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CHECK (unit_text <> '')
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
