CREATE TABLE IF NOT EXISTS market_notices (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  station_id VARCHAR(128) NOT NULL,
  title VARCHAR(80) NOT NULL,
  body TEXT NOT NULL,
  published_at VARCHAR(32) NOT NULL,
  withdrawn_at VARCHAR(32),
  KEY idx_market_notices_public (withdrawn_at, published_at DESC, id DESC),
  KEY idx_market_notices_station (station_id, published_at DESC, id DESC),
  CONSTRAINT fk_market_notices_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS market_model_directories (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  models_json MEDIUMTEXT NOT NULL,
  revision BIGINT NOT NULL DEFAULT 1,
  CONSTRAINT fk_market_directories_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (revision > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS market_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  reference_rate VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS public_price_history (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  station_id VARCHAR(128) NOT NULL,
  label VARCHAR(40) NOT NULL,
  unit_text VARCHAR(40) NOT NULL,
  effective_ms BIGINT NOT NULL,
  amount VARCHAR(24),
  previous_amount VARCHAR(24),
  is_adjustment TINYINT GENERATED ALWAYS AS (previous_amount IS NOT NULL) VIRTUAL,
  KEY idx_public_price_series (station_id, label, unit_text, effective_ms DESC, id DESC),
  KEY idx_public_price_events (is_adjustment, effective_ms DESC, id DESC),
  CONSTRAINT fk_price_history_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (unit_text <> ''),
  CHECK (previous_amount IS NULL OR (amount IS NOT NULL AND previous_amount <> amount))
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
