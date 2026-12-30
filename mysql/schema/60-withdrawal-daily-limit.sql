-- 会员每日提现申请次数上限（按北京时间自然日 00:00–23:59 计算，默认 1 次）。
CREATE TABLE IF NOT EXISTS withdrawal_daily_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  daily_limit INT NOT NULL,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
