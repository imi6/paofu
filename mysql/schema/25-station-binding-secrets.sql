-- Encrypted APIHub password for existing-account binding review.
CREATE TABLE IF NOT EXISTS station_binding_secrets (
  binding_id CHAR(36) NOT NULL PRIMARY KEY,
  password_box BLOB NOT NULL,
  FOREIGN KEY (binding_id) REFERENCES station_bindings(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
