-- 提现申请提交时选择的收款方式快照（明细与收款码均加密保存），供管理员打款核对。
CREATE TABLE IF NOT EXISTS member_withdrawal_payouts (
  request_id VARCHAR(64) NOT NULL,
  member_id VARCHAR(128) NOT NULL,
  method VARCHAR(16) NOT NULL,
  details_box BLOB NOT NULL,
  qr_box MEDIUMBLOB NULL,
  qr_type VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (request_id),
  KEY member_created (member_id, created_at),
  FOREIGN KEY (request_id) REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
