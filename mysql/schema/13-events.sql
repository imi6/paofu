CREATE TABLE IF NOT EXISTS security_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_type VARCHAR(24) NOT NULL CHECK (event_type IN (
    'admin.ok', 'admin.reject', 'admin.locked', 'admin.logout', 'cf.reject',
    'member.ok', 'member.reject', 'member.logout', 'mfa.enabled', 'mfa.disabled',
    'mfa.recovery', 'mfa.reject', 'mfa.ok', 'member.export', 'admin.export'
  )),
  subject_hash CHAR(64) NULL CHECK (subject_hash IS NULL OR subject_hash REGEXP '^[0-9a-f]{64}$'),
  created_at BIGINT NOT NULL,
  INDEX security_events_time (created_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
