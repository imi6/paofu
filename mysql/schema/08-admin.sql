CREATE TABLE IF NOT EXISTS admin_sessions (
  session_hash CHAR(64) NOT NULL PRIMARY KEY,
  account_hash CHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX admin_sessions_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  bucket CHAR(64) NOT NULL PRIMARY KEY,
  attempts TINYINT UNSIGNED NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX admin_login_attempts_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
