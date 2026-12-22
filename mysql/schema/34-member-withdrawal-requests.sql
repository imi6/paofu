-- 会员按绑定账号可申请结算刀数提交的提现申请，由管理员在后台审核。
CREATE TABLE IF NOT EXISTS member_withdrawal_requests (
  id VARCHAR(64) NOT NULL,
  member_id VARCHAR(128) NOT NULL,
  station_id VARCHAR(128) NOT NULL,
  station_name VARCHAR(255) NOT NULL,
  account_masked VARCHAR(255) NOT NULL,
  amount_usd VARCHAR(32) NOT NULL,
  total_usd VARCHAR(32) NOT NULL,
  settled_usd VARCHAR(32) NOT NULL,
  status VARCHAR(16) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  reviewed_at VARCHAR(32) NULL,
  reviewed_by VARCHAR(128) NULL,
  PRIMARY KEY (id),
  KEY member_created (member_id, created_at),
  KEY status_created (status, created_at),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
