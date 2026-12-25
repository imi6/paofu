-- 管理员拒绝提现申请时填写的拒绝原因，供会员在账单页查看。
CREATE TABLE IF NOT EXISTS member_withdrawal_rejection_reasons (
  request_id VARCHAR(64) NOT NULL,
  member_id VARCHAR(128) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (request_id),
  KEY member_created (member_id, created_at),
  FOREIGN KEY (request_id) REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
