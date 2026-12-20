CREATE TABLE IF NOT EXISTS member_mfa (
  member_id VARCHAR(128) PRIMARY KEY,
  secret_box MEDIUMBLOB NOT NULL,
  expires_at BIGINT,
  enabled_at BIGINT,
  last_step BIGINT,
  starts INT UNSIGNED NOT NULL DEFAULT 1,
  failures INT UNSIGNED NOT NULL DEFAULT 0,
  retry_at BIGINT NOT NULL DEFAULT 0,
  CHECK ((enabled_at IS NULL AND expires_at IS NOT NULL AND last_step IS NULL)
      OR (enabled_at IS NOT NULL AND expires_at IS NULL AND last_step IS NOT NULL)),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS member_mfa_recovery (
  member_id VARCHAR(128) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  PRIMARY KEY (member_id, code_hash),
  FOREIGN KEY (member_id) REFERENCES member_mfa(member_id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS admin_totp_steps (
  factor_hash CHAR(64) PRIMARY KEY,
  last_step BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
