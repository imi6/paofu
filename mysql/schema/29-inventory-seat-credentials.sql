-- 子账号凭据单独加密保存，领取时绑定到领取会员。
CREATE TABLE IF NOT EXISTS inventory_seat_credentials (
  seat_id BIGINT NOT NULL PRIMARY KEY,
  station_id VARCHAR(128) NOT NULL,
  account_hash CHAR(64) NOT NULL UNIQUE,
  credential_box BLOB NOT NULL,
  CONSTRAINT fk_inventory_credential_seat FOREIGN KEY (seat_id)
    REFERENCES inventory_seats(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
