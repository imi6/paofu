-- 后台预设的平台分组与套餐标签，供号台管理与前台筛选排序使用。
CREATE TABLE IF NOT EXISTS platform_group_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  groups_json TEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
