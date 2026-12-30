-- 合作页公开表单的按 IP 提交频率限制（每分钟 / 每天）。
CREATE TABLE IF NOT EXISTS partner_application_attempts (
  bucket CHAR(64) PRIMARY KEY,
  attempts INT NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX partner_application_attempts_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
