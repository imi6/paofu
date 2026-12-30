-- 合作页「台子入驻与批量开户」提交的合作工单，由管理员在后台查看。
CREATE TABLE IF NOT EXISTS partner_applications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  team_name VARCHAR(80) NOT NULL,
  contact_method VARCHAR(24) NOT NULL,
  contact_account VARCHAR(120) NOT NULL,
  tracks VARCHAR(255) NOT NULL,
  details VARCHAR(2000) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY partner_applications_created (created_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
