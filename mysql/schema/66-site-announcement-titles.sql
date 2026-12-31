-- 首页公告增加标题，列表仅展示标题，详情展示标题与内容。
CREATE TABLE IF NOT EXISTS site_announcement_titles (
  announcement_id VARCHAR(128) NOT NULL PRIMARY KEY,
  title VARCHAR(80) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_site_announcement_titles_announcement FOREIGN KEY (announcement_id) REFERENCES site_announcements(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
