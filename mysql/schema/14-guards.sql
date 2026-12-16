CREATE TABLE IF NOT EXISTS turnstile_redemptions (
  token_hash BINARY(32) NOT NULL PRIMARY KEY,
  expires_at BIGINT NOT NULL,
  INDEX turnstile_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS field_vault_binding (
  id TINYINT NOT NULL PRIMARY KEY,
  probe VARBINARY(2048) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
