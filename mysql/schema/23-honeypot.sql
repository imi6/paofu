-- Honeypot hits and automatic bans (IP + member) triggered by decoy endpoints.
CREATE TABLE IF NOT EXISTS honeypot_hits (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ip VARCHAR(45) NOT NULL,
  ip_network VARCHAR(64) NOT NULL,
  path VARCHAR(255) NOT NULL,
  method VARCHAR(10) NOT NULL,
  user_agent VARCHAR(255) NOT NULL,
  referer VARCHAR(255) NOT NULL,
  accept_language VARCHAR(64) NOT NULL,
  country VARCHAR(8) NOT NULL,
  member_id VARCHAR(128) NULL,
  slack VARCHAR(16) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  INDEX honeypot_hits_time (created_at, id),
  INDEX honeypot_hits_ip (ip, created_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS ip_bans (
  ip VARCHAR(45) NOT NULL PRIMARY KEY,
  ip_network VARCHAR(64) NOT NULL,
  reason VARCHAR(64) NOT NULL,
  hits INT NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  banned_by VARCHAR(64) NOT NULL,
  INDEX ip_bans_network (ip_network, expires_at),
  INDEX ip_bans_expiry (expires_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS member_bans (
  member_id VARCHAR(128) NOT NULL PRIMARY KEY,
  reason VARCHAR(64) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  banned_by VARCHAR(64) NOT NULL,
  INDEX member_bans_expiry (expires_at),
  CONSTRAINT fk_member_bans_member FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
