-- 管理员为会员席位手动登记的已结算刀数，供前台计算可申请结算刀数。
CREATE TABLE IF NOT EXISTS member_seat_settlements (
  member_id VARCHAR(128) NOT NULL,
  station_id VARCHAR(128) NOT NULL,
  settled_usd VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (member_id, station_id),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
