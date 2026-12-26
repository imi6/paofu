-- 总供应商上游累计跑量持久化汇总。按供应商记录账号高水位，换号或上游归零时继续累加新账号总额。
CREATE TABLE IF NOT EXISTS supplier_volume_totals (
  provider VARCHAR(16) NOT NULL PRIMARY KEY,
  account_hash CHAR(64) NOT NULL DEFAULT '',
  last_total_units BIGINT NOT NULL DEFAULT 0,
  accumulated_units BIGINT NOT NULL DEFAULT 0,
  last_fetched_at VARCHAR(32) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
