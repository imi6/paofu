-- 首页公告支持多条记录，逐条展示与保存。
CREATE TABLE IF NOT EXISTS site_announcements (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  content VARCHAR(300) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_site_announcements_order (sort_order, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
