-- 后台控制会员是否可绑定支付宝 / 微信收款码。默认开启，保持原有行为。
CREATE TABLE IF NOT EXISTS payout_method_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  alipay_enabled TINYINT NOT NULL DEFAULT 1,
  wechat_enabled TINYINT NOT NULL DEFAULT 1,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1),
  CHECK (alipay_enabled IN (0, 1) AND wechat_enabled IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
