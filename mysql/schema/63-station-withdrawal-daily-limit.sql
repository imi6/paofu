-- 每个号台可单独设置每日提现申请次数；NULL 表示沿用全局默认次数。
ALTER TABLE station_withdrawal_settings ADD COLUMN daily_limit INT NULL DEFAULT NULL;
