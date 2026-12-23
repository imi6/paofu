-- 号台结算单价（人民币 / 1 USD 额度）及调价时按会员记录的分界档位。
-- 调价只影响分界之后的额度，历史已打款不追溯。
CREATE TABLE IF NOT EXISTS station_settlement_prices (
  station_id VARCHAR(128) NOT NULL,
  price_cny VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  updated_by VARCHAR(128) NOT NULL,
  PRIMARY KEY (station_id),
  FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS member_settlement_price_tiers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  member_id VARCHAR(128) NOT NULL,
  station_id VARCHAR(128) NOT NULL,
  from_usd VARCHAR(32) NOT NULL,
  price_cny VARCHAR(32) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY member_station_from (member_id, station_id, from_usd),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 提现申请创建时快照的应结人民币金额与分段明细，审批时按该快照展示。
CREATE TABLE IF NOT EXISTS member_withdrawal_payables (
  request_id VARCHAR(64) NOT NULL,
  member_id VARCHAR(128) NOT NULL,
  amount_cny VARCHAR(32) NOT NULL,
  breakdown_json TEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (request_id),
  FOREIGN KEY (request_id) REFERENCES member_withdrawal_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
