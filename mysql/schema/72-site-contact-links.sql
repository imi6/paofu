-- 全站右侧悬浮联系栏：TG 频道与在线客服链接（官方社群、联系咨询沿用 site_settings）。
CREATE TABLE IF NOT EXISTS site_contact_links (
  id TINYINT NOT NULL PRIMARY KEY,
  telegram_url VARCHAR(500) NOT NULL,
  service_url VARCHAR(500) NOT NULL,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
