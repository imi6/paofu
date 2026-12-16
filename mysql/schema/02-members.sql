CREATE TABLE IF NOT EXISTS members (
  id VARCHAR(128) PRIMARY KEY,
  name TEXT NOT NULL,
  telegram_id VARCHAR(128) UNIQUE,
  local_login VARCHAR(128) UNIQUE,
  password_salt VARCHAR(128),
  password_hash VARCHAR(128),
  last_active_at VARCHAR(32) NOT NULL,
  CHECK ((telegram_id IS NOT NULL AND local_login IS NULL AND password_salt IS NULL AND password_hash IS NULL)
      OR (telegram_id IS NULL AND local_login IS NOT NULL AND password_salt IS NOT NULL AND password_hash IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS member_sessions (
  session_hash CHAR(64) PRIMARY KEY,
  member_id VARCHAR(128) NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX member_sessions_expiry (expires_at),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS member_attempts (
  bucket CHAR(64) PRIMARY KEY,
  attempts INT NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX member_attempts_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS member_telegram_challenges (
  browser_hash CHAR(64) PRIMARY KEY,
  start_hash CHAR(64) NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  telegram_id VARCHAR(128),
  callback_hash CHAR(64) UNIQUE,
  code_hash CHAR(64),
  failures INT NOT NULL DEFAULT 0,
  verified TINYINT NOT NULL DEFAULT 0,
  confirmed TINYINT NOT NULL DEFAULT 0,
  INDEX member_challenges_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS member_telegram_links (
  member_id VARCHAR(128) PRIMARY KEY,
  telegram_id VARCHAR(128) NOT NULL UNIQUE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS member_telegram_link_requests (
  member_id VARCHAR(128) PRIMARY KEY,
  start_hash CHAR(64) NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  telegram_id VARCHAR(128),
  callback_hash CHAR(64) UNIQUE,
  confirmed TINYINT NOT NULL DEFAULT 0,
  INDEX member_link_requests_expiry (expires_at),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS telegram_identity_locks (
  lock_hash CHAR(64) PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
