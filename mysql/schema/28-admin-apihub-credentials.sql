CREATE TABLE IF NOT EXISTS admin_apihub_credentials (
  id TINYINT NOT NULL PRIMARY KEY,
  username_box VARBINARY(2048) NOT NULL,
  password_box VARBINARY(2048) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
