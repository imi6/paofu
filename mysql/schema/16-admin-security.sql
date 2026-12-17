CREATE TABLE IF NOT EXISTS admin_security_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  turnstile_site_key VARCHAR(255) NOT NULL DEFAULT '',
  turnstile_hostname VARCHAR(253) NOT NULL DEFAULT '',
  turnstile_secret_box VARBINARY(2048),
  admin_totp_secret_box VARBINARY(2048),
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
