CREATE TABLE IF NOT EXISTS telegram_receipts (
  seq BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bot VARCHAR(32) NOT NULL,
  update_id BIGINT,
  outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('handled', 'ignored', 'confirmed', 'denied', 'duplicate', 'login')),
  `at` BIGINT NOT NULL,
  UNIQUE KEY telegram_receipts_by_update (bot, update_id),
  KEY telegram_receipts_by_time (bot, `at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS telegram_activity (
  bot VARCHAR(32) NOT NULL PRIMARY KEY,
  last_update BIGINT,
  last_login BIGINT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS telegram_bot_locales (
  telegram_id VARCHAR(32) NOT NULL PRIMARY KEY,
  locale VARCHAR(5) NOT NULL CHECK (locale IN ('zh-CN', 'en'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS telegram_opening_choices (
  owner_hash CHAR(64) NOT NULL PRIMARY KEY,
  nonce VARCHAR(22) NOT NULL,
  station_id VARCHAR(128) NOT NULL,
  station_name TEXT NOT NULL,
  member_id VARCHAR(128),
  expires_at BIGINT NOT NULL,
  KEY telegram_choice_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
