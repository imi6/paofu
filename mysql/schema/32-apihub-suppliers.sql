-- 总供应商下游账单的完整供应商账号目录，每次后台同步后保存全部用户名和各自额度（均加密）。
CREATE TABLE IF NOT EXISTS apihub_suppliers (
  account_hash CHAR(64) NOT NULL PRIMARY KEY,
  username_box BLOB NOT NULL,
  summary_box BLOB NOT NULL,
  fetched_at VARCHAR(32) NOT NULL,
  INDEX apihub_supplier_fetched (fetched_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
