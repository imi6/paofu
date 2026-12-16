CREATE TABLE IF NOT EXISTS member_mfa_challenges (
  challenge_hash CHAR(64) PRIMARY KEY,
  member_id VARCHAR(128) NOT NULL,
  telegram_username VARCHAR(128),
  expires_at BIGINT NOT NULL,
  failures TINYINT UNSIGNED NOT NULL DEFAULT 0,
  INDEX member_mfa_challenges_expiry (expires_at),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
