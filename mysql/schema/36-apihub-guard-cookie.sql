-- Encrypted rotating APIHub anti-bot cookie (_ok3_), configured by an administrator.
CREATE TABLE IF NOT EXISTS apihub_guard_cookie (
  id TINYINT NOT NULL PRIMARY KEY,
  cookie_box VARBINARY(2048) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
