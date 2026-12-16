CREATE TABLE IF NOT EXISTS station_inventory (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  mode VARCHAR(16) NOT NULL DEFAULT 'paused',
  message VARCHAR(200) NOT NULL DEFAULT '',
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_inventory_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (mode IN ('open', 'paused', 'legacy')),
  CHECK (revision > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS inventory_seats (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(32) COLLATE utf8mb4_0900_as_ci NOT NULL,
  added_at VARCHAR(32) NOT NULL,
  available_station_id VARCHAR(128),
  member_id VARCHAR(128),
  claimed_station_id VARCHAR(128),
  claimed_station_name TEXT,
  claimed_at VARCHAR(32),
  UNIQUE KEY idx_inventory_code (code),
  UNIQUE KEY idx_inventory_member_station (member_id, claimed_station_id),
  KEY idx_inventory_available (available_station_id, id),
  KEY idx_inventory_history (claimed_at DESC, id DESC),
  CONSTRAINT fk_inventory_available FOREIGN KEY (available_station_id)
    REFERENCES station_inventory(station_id) ON DELETE CASCADE,
  CHECK (REGEXP_LIKE(code, '[A-Za-z0-9]', 'c') AND NOT REGEXP_LIKE(code, '[^A-Za-z0-9_-]', 'c')),
  CHECK (
    (available_station_id IS NOT NULL AND member_id IS NULL AND claimed_station_id IS NULL
      AND claimed_station_name IS NULL AND claimed_at IS NULL)
    OR
    (available_station_id IS NULL AND member_id IS NOT NULL AND CHAR_LENGTH(TRIM(member_id)) > 0
      AND claimed_station_id IS NOT NULL AND claimed_station_name IS NOT NULL AND claimed_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS opening_requests (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  seq BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  member_id VARCHAR(128) NOT NULL,
  station_id VARCHAR(128) NOT NULL,
  station_name TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at VARCHAR(32) NOT NULL,
  reviewed_at VARCHAR(32),
  active TINYINT GENERATED ALWAYS AS (IF(status = 'rejected', NULL, 1)) VIRTUAL,
  UNIQUE KEY idx_opening_active (member_id, station_id, active),
  KEY idx_opening_member (member_id, created_at DESC, seq DESC),
  KEY idx_opening_status (status, created_at DESC, seq DESC),
  KEY idx_opening_created (created_at DESC, seq DESC),
  CHECK (status IN ('pending', 'approved', 'rejected')),
  CHECK ((status = 'pending') = (reviewed_at IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
