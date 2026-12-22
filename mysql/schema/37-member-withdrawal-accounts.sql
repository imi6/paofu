-- 提现申请提交时绑定的完整账号快照，加密保存供管理员打款核对。
CREATE TABLE IF NOT EXISTS member_withdrawal_accounts (
  request_id VARCHAR(64) NOT NULL,
  member_id VARCHAR(128) NOT NULL,
  account_box VARBINARY(2048) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (request_id),
  KEY member_created (member_id, created_at),
  FOREIGN KEY (request_id) REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
