-- 会员结算方式（随结 / 日结）与对应的全局结算汇率（元 / USDT）。
-- 号台单独配置的 station_exchange_rates 优先于结算方式汇率。
CREATE TABLE IF NOT EXISTS settlement_method_rates (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  instant_rate VARCHAR(32) NOT NULL,
  daily_rate VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  updated_by VARCHAR(128) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS member_settlement_methods (
  member_id VARCHAR(128) NOT NULL PRIMARY KEY,
  method VARCHAR(16) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT member_settlement_methods_method_check CHECK (method IN ('instant', 'daily')),
  CONSTRAINT member_settlement_methods_member_fk FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 提现申请创建时快照使用的汇率，之后调整汇率不影响已提交申请。
CREATE TABLE IF NOT EXISTS member_withdrawal_rates (
  request_id VARCHAR(64) NOT NULL PRIMARY KEY,
  rate VARCHAR(32) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  CONSTRAINT member_withdrawal_rates_request_fk FOREIGN KEY (request_id) REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
