-- NonoAPI 自动开号时新子账号的产品结算比例（AS=Google AI Studio，GCP=Vertex 3系，单位 %）。
CREATE TABLE IF NOT EXISTS station_nonoapi_provision_rates (
  station_id VARCHAR(128) NOT NULL PRIMARY KEY,
  gas_rate INT NOT NULL DEFAULT 76,
  gcp_rate INT NOT NULL DEFAULT 34,
  updated_at VARCHAR(32) NOT NULL,
  CONSTRAINT fk_nonoapi_provision_rates_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
  CHECK (gas_rate >= 0 AND gas_rate <= 100),
  CHECK (gcp_rate >= 0 AND gcp_rate <= 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
