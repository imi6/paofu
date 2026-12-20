CREATE TABLE IF NOT EXISTS billing_records (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  member_id VARCHAR(128) NOT NULL,
  station_id VARCHAR(128) NOT NULL,
  station_name TEXT NOT NULL,
  quote_id VARCHAR(128) NOT NULL,
  quote_label TEXT NOT NULL,
  unit_text TEXT NOT NULL,
  amount VARCHAR(32) NOT NULL,
  rate VARCHAR(32) NOT NULL,
  start_date VARCHAR(10) NOT NULL,
  end_date VARCHAR(10) NOT NULL,
  usage_units BIGINT,
  cny_fen BIGINT,
  usdt VARCHAR(64),
  receipt VARCHAR(160),
  created_at VARCHAR(32) NOT NULL,
  verified_at VARCHAR(32),
  paid_at VARCHAR(32),
  UNIQUE KEY idx_billing_receipt (receipt),
  UNIQUE KEY idx_billing_period (member_id, station_id, quote_id, start_date, end_date),
  KEY idx_billing_overlap (member_id, station_id, end_date, start_date),
  KEY idx_billing_member (member_id, end_date DESC, created_at DESC, id DESC),
  CHECK (end_date >= start_date),
  CHECK (usage_units >= 0),
  CHECK (cny_fen >= 0),
  CHECK ((verified_at IS NULL) = (usage_units IS NULL)
     AND (verified_at IS NULL) = (cny_fen IS NULL)
     AND (verified_at IS NULL) = (usdt IS NULL)),
  CHECK ((paid_at IS NULL AND receipt IS NULL) OR
         (paid_at IS NOT NULL AND verified_at IS NOT NULL AND receipt IS NOT NULL AND CHAR_LENGTH(TRIM(receipt)) > 0))
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS settlement_profiles (
  member_id VARCHAR(128) NOT NULL PRIMARY KEY,
  binance_uid VARCHAR(20) NOT NULL,
  bsc_address VARCHAR(42) NOT NULL,
  tron_address VARCHAR(34) NOT NULL,
  alipay MEDIUMBLOB,
  wechat MEDIUMBLOB,
  revision VARCHAR(128) NOT NULL,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
