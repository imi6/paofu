-- 公开「结算U总额」的自定义补录额度（4 位小数 U），实际展示值 = 自定义额度 + 已批准提现记录的应结 U 合计。
CREATE TABLE IF NOT EXISTS settlement_u_totals (
  id TINYINT NOT NULL PRIMARY KEY,
  custom_units BIGINT NOT NULL DEFAULT 0,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
