CREATE TABLE IF NOT EXISTS member_registration_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  revision INT NOT NULL,
  local_enabled TINYINT NOT NULL,
  registration_open TINYINT NOT NULL,
  email_mode VARCHAR(16) NOT NULL,
  allow_domains TEXT NOT NULL,
  deny_domains TEXT NOT NULL,
  block_disposable TINYINT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS member_emails (
  member_id VARCHAR(128) NOT NULL PRIMARY KEY,
  email_hash CHAR(64) NOT NULL UNIQUE,
  email_cipher BLOB NOT NULL,
  verified_at BIGINT NULL,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS member_email_codes (
  email_hash CHAR(64) NOT NULL PRIMARY KEY,
  ref_hash CHAR(64) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  attempts INT NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX member_email_codes_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
