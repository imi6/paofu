CREATE TABLE IF NOT EXISTS stations (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  name VARCHAR(128) NOT NULL DEFAULT '',
  service_types TEXT NOT NULL DEFAULT ('[]'),
  model_tags TEXT NOT NULL DEFAULT ('[]'),
  platform_tags TEXT NOT NULL DEFAULT ('[]'),
  model_description TEXT NOT NULL DEFAULT (''),
  account_tags TEXT NOT NULL DEFAULT ('[]'),
  requirement_text TEXT NOT NULL DEFAULT (''),
  collection_status VARCHAR(16) NOT NULL DEFAULT 'unknown',
  publication_status VARCHAR(16) NOT NULL DEFAULT 'draft',
  public_note TEXT NOT NULL DEFAULT (''),
  internal_note TEXT NOT NULL DEFAULT (''),
  source_text TEXT NOT NULL DEFAULT (''),
  website_url TEXT NOT NULL DEFAULT (''),
  is_pinned TINYINT NOT NULL DEFAULT 0,
  instant_settlement TINYINT NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  version BIGINT NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  public_updated_at VARCHAR(32),
  KEY idx_stations_public_order (publication_status, collection_status, sort_order),
  CHECK (collection_status IN ('unknown', 'collecting', 'paused', 'full')),
  CHECK (publication_status IN ('draft', 'published', 'archived')),
  CHECK (is_pinned IN (0, 1)),
  CHECK (instant_settlement IN (0, 1)),
  CHECK (version > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS station_quotes (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  station_id VARCHAR(128) NOT NULL,
  label VARCHAR(40) NOT NULL DEFAULT '',
  amount VARCHAR(24) NOT NULL,
  price_increased TINYINT NOT NULL DEFAULT 0,
  unit_text VARCHAR(40) NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT (''),
  sort_order BIGINT NOT NULL DEFAULT 0,
  KEY idx_quotes_station_order (station_id, sort_order),
  CONSTRAINT fk_quotes_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (price_increased IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS site_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  site_name VARCHAR(128) NOT NULL,
  introduction TEXT NOT NULL,
  announcement TEXT NOT NULL,
  cooperation_text TEXT NOT NULL,
  channel_url TEXT NOT NULL,
  contact_url TEXT NOT NULL,
  site_url TEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS change_logs (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  station_id VARCHAR(128),
  station_name TEXT NOT NULL,
  `action` VARCHAR(128) NOT NULL,
  actor TEXT NOT NULL,
  changes_json MEDIUMTEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_change_logs_created (created_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS public_daily_visitors (
  visit_date VARCHAR(10) NOT NULL,
  visitor_hash VARCHAR(64) NOT NULL,
  first_seen_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (visit_date, visitor_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
